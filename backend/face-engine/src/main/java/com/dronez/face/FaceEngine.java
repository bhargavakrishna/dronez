package com.dronez.face;

import java.util.List;

/** Finds faces and turns them into comparable numbers. Safe to use from many threads. */
public interface FaceEngine {

    /** Faces in source pixels, best first. */
    List<FaceBox> detect(RgbImage image);

    /** Unit-length identity vector for one face. */
    float[] embed(RgbImage image, List<Point> landmarks);

    static double cosine(float[] a, float[] b) {
        double sum = 0;
        for (int i = 0; i < a.length; i++) sum += a[i] * b[i];
        return sum;
    }

    static float[] normalise(float[] v) {
        double norm = Math.sqrt(cosine(v, v));
        if (!(norm > 0)) throw new IllegalArgumentException("Face embedding is empty");
        float[] out = new float[v.length];
        for (int i = 0; i < v.length; i++) out[i] = (float) (v[i] / norm);
        return out;
    }
}
