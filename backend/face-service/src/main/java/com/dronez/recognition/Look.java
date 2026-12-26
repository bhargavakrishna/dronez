package com.dronez.recognition;

import com.dronez.data.face.GalleryHit;
import com.dronez.face.FaceBox;
import com.dronez.face.FaceCrops;
import com.dronez.face.Point;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;

/**
 * One look at one face.
 *
 * @param hit closest enrolled person, however weak; null when nobody is enrolled
 */
record Look(double quality, GalleryHit hit, FaceCrops crops) {
    private static final int MAX_KEPT = 8;

    /** Keeps the best looks, so a few sharp views outvote many blurred ones. */
    static List<Look> add(List<Look> looks, Look next) {
        return Stream.concat(looks.stream(), Stream.of(next))
                .sorted(Comparator.comparingDouble(Look::quality).reversed()).limit(MAX_KEPT).toList();
    }

    /** 0..1 from size, detector certainty and how squarely the face looks at the camera. */
    static double rate(FaceBox box) {
        Point rightEye = box.landmarks().get(0);
        Point leftEye = box.landmarks().get(1);
        Point nose = box.landmarks().get(2);
        double eyes = Math.hypot(leftEye.x() - rightEye.x(), leftEye.y() - rightEye.y());
        double offCentre = Math.abs(nose.x() - (leftEye.x() + rightEye.x()) / 2) / Math.max(eyes, 1);
        return Math.min(1, box.longestSide() / 112) * box.score() * Math.max(0, 1 - offCentre);
    }
}
