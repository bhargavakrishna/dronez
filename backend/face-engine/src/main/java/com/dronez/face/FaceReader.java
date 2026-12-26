package com.dronez.face;

import com.dronez.face.RgbImage.Region;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;

/**
 * What can be read from one face in a camera picture. Live drones and recorded videos both use this, so a person
 * scores the same in either.
 *
 * @param raw      identity from the untouched picture, for following a face from picture to picture
 * @param identity what to compare with enrolled people
 */
public record FaceReader(FaceBox box, float[] raw, FaceCrops crops, float[] identity) {
    /** Camera pictures are never larger than this for analysis; faces keep enough pixels at 1080p. */
    public static final int MAX_SIDE = 1920;
    /** From this size up, enhancement was measured to make no difference to matching. */
    private static final double CLEAR_FACE_PX = 112;

    public static FaceReader read(FaceEngine engine, RgbImage img, FaceBox box) {
        float[] raw = engine.embed(img, box.landmarks());
        FaceCrops crops = FaceCrops.of(img, box);
        return new FaceReader(box, raw, crops, box.longestSide() < CLEAR_FACE_PX ? withEnhanced(engine, raw, img, box, crops) : raw);
    }

    /** Averages the untouched face with its enhanced version: better on small faces, no worse on clear ones. */
    private static float[] withEnhanced(FaceEngine engine, float[] raw, RgbImage img, FaceBox box, FaceCrops crops) {
        RgbImage image = Pictures.decode(crops.enhanced(), MAX_SIDE, Pictures.FRAME_PIXELS);
        return faceAt(engine.detect(image), image, Spot.of(box, FaceCrops.region(img, box))).map(face -> {
            float[] vector = engine.embed(image, face.landmarks());
            float[] sum = new float[raw.length];
            for (int i = 0; i < sum.length; i++) sum[i] = raw[i] + vector[i];
            return FaceEngine.normalise(sum);
        }).orElse(raw);
    }

    /** Where a face sits inside its own crop, as fractions of the crop. */
    record Spot(double x, double y, double size) {
        static Spot of(FaceBox b, Region r) {
            return new Spot((b.x() + b.w() / 2 - r.left()) / r.width(), (b.y() + b.h() / 2 - r.top()) / r.height(), b.longestSide() / r.width());
        }

        double offset(FaceBox f, RgbImage img) {
            double dy = ((f.y() + f.h() / 2) / img.height() - y) * img.height() / img.width();
            return Math.hypot((f.x() + f.w() / 2) / img.width() - x, dy);
        }
    }

    /** The face the crop was made for. In a crowd a neighbour is in it too, and must never be mixed in. */
    static Optional<FaceBox> faceAt(List<FaceBox> faces, RgbImage img, Spot spot) {
        return faces.stream().filter(f -> spot.offset(f, img) < spot.size() * 0.3)
                .min(Comparator.comparingDouble(f -> spot.offset(f, img)));
    }
}
