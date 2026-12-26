package com.dronez.face;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.function.Function;
import java.util.stream.IntStream;

/** Turns the raw output of the YuNet face detector (OpenCV zoo, 2023mar export) into boxes. */
final class YuNet {
    static final int SIZE = 640;
    static final int[] STRIDES = {8, 16, 32};
    private static final double MIN_SCORE = 0.7;
    private static final int MAX_FACES = 50;

    private YuNet() {}

    /** {@code scale} = model pixels per source pixel, so boxes come back in source pixels, best first. */
    static List<FaceBox> decode(Function<String, float[]> outputs, double scale) {
        List<FaceBox> candidates = new ArrayList<>();
        for (int stride : STRIDES) candidates.addAll(decodeStride(outputs, stride, scale));
        List<FaceBox> kept = new ArrayList<>();
        candidates.stream().sorted(Comparator.comparingDouble(FaceBox::score).reversed()).forEach(f -> {
            if (kept.size() < MAX_FACES && kept.stream().noneMatch(k -> k.iou(f) > 0.3)) kept.add(f);
        });
        return List.copyOf(kept);
    }

    private static List<FaceBox> decodeStride(Function<String, float[]> outputs, int stride, double scale) {
        float[] cls = outputs.apply("cls_" + stride);
        float[] obj = outputs.apply("obj_" + stride);
        float[] box = outputs.apply("bbox_" + stride);
        float[] kps = outputs.apply("kps_" + stride);
        int cols = SIZE / stride;
        double px = stride / scale;
        return IntStream.range(0, cls.length)
                .filter(i -> score(cls[i], obj[i]) >= MIN_SCORE)
                .mapToObj(i -> {
                    int col = i % cols;
                    int row = i / cols;
                    double w = Math.exp(box[i * 4 + 2]) * px;
                    double h = Math.exp(box[i * 4 + 3]) * px;
                    List<Point> landmarks = IntStream.range(0, 5)
                            .mapToObj(k -> new Point((col + kps[i * 10 + k * 2]) * px, (row + kps[i * 10 + k * 2 + 1]) * px)).toList();
                    return new FaceBox((col + box[i * 4]) * px - w / 2, (row + box[i * 4 + 1]) * px - h / 2, w, h, score(cls[i], obj[i]), landmarks);
                }).toList();
    }

    private static double score(float cls, float obj) {
        return Math.sqrt(Math.clamp(cls, 0f, 1f) * (double) Math.clamp(obj, 0f, 1f));
    }
}
