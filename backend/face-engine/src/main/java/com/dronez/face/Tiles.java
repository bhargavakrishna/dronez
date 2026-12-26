package com.dronez.face;

import com.dronez.face.RgbImage.Region;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.function.Function;
import java.util.stream.IntStream;

/**
 * The detector shrinks every picture to 640 px, which erases people seen from a drone. So look at the whole picture
 * for large faces and, when faces of the wanted size would be lost, at full-size tiles too.
 */
public final class Tiles {
    /** Tiles overlap by this much, so a small face on a seam is whole in one of them. */
    private static final int OVERLAP = 128;
    /** Faces smaller than this inside the detector's 640 px picture are often missed. */
    private static final double DETECTABLE_PX = 12;
    /** Longest side below which different people start to look alike to the matcher. */
    private static final double SMALL_FACE_PX = 48;
    /** Measured on drone video from about 6 m: strangers this small often score 0.45 to 0.5. */
    private static final double SMALL_FACE_MARGIN = 0.1;
    private static final double MAX_THRESHOLD = 0.95;

    private Tiles() {}

    /** @param together runs independent pieces of work at the same time and returns every result */
    public static List<FaceBox> detect(FaceEngine engine, RgbImage img, int minFacePx,
                                       Function<List<Callable<List<FaceBox>>>, List<List<FaceBox>>> together) {
        List<Callable<List<FaceBox>>> looks = new ArrayList<>();
        looks.add(() -> engine.detect(img));
        double shrink = (double) YuNet.SIZE / Math.max(img.width(), img.height());
        if (shrink < 1 && minFacePx * shrink < DETECTABLE_PX) {
            for (int top : origins(img.height())) {
                for (int left : origins(img.width())) looks.add(() -> detectTile(engine, img, left, top));
            }
        }
        List<FaceBox> kept = new ArrayList<>();
        for (List<FaceBox> found : together.apply(looks)) {
            for (FaceBox b : found) if (kept.stream().noneMatch(k -> isSameFace(k, b))) kept.add(b);
        }
        return List.copyOf(kept);
    }

    /** {@code largestPx} is the best view of this person so far, so walking away does not withdraw a good match. */
    public static double matchThreshold(double base, double largestPx) {
        return largestPx < SMALL_FACE_PX ? Math.min(MAX_THRESHOLD, base + SMALL_FACE_MARGIN) : base;
    }

    static int[] origins(int length) {
        if (length <= YuNet.SIZE) return new int[] {0};
        int last = length - YuNet.SIZE;
        int step = YuNet.SIZE - OVERLAP;
        int count = Math.ceilDiv(last, step);
        return IntStream.rangeClosed(0, count).map(i -> Math.min(last, i * step)).toArray();
    }

    private static List<FaceBox> detectTile(FaceEngine engine, RgbImage img, int left, int top) {
        Region tile = new Region(left, top, Math.min(YuNet.SIZE, img.width() - left), Math.min(YuNet.SIZE, img.height() - top));
        return engine.detect(img.crop(tile)).stream().filter(b -> !isCut(b, tile, img)).map(b -> b.shift(left, top)).toList();
    }

    /** A face touching an inner edge is cut off; the neighbouring tile or the whole picture has all of it. */
    private static boolean isCut(FaceBox b, Region t, RgbImage img) {
        return (t.left() > 0 && b.x() <= 1) || (t.top() > 0 && b.y() <= 1)
                || (t.left() + t.width() < img.width() && b.x() + b.w() >= t.width() - 1)
                || (t.top() + t.height() < img.height() && b.y() + b.h() >= t.height() - 1);
    }

    private static boolean isSameFace(FaceBox a, FaceBox b) {
        return a.iou(b) > 0.3 || a.intersection(b) / Math.min(a.area(), b.area()) > 0.6;
    }
}
