package com.dronez.face;

import java.util.List;

/** @param landmarks right eye, left eye, nose tip, right and left mouth corner (the person's own right and left) */
public record FaceBox(double x, double y, double w, double h, double score, List<Point> landmarks) {

    public double area() {
        return w * h;
    }

    public double longestSide() {
        return Math.max(w, h);
    }

    /** Shared area as a share of both boxes together. */
    public double iou(FaceBox o) {
        double shared = intersection(o);
        return shared == 0 ? 0 : shared / (area() + o.area() - shared);
    }

    double intersection(FaceBox o) {
        double width = Math.min(x + w, o.x + o.w) - Math.max(x, o.x);
        double height = Math.min(y + h, o.y + o.h) - Math.max(y, o.y);
        return width <= 0 || height <= 0 ? 0 : width * height;
    }

    FaceBox shift(double dx, double dy) {
        return new FaceBox(x + dx, y + dy, w, h, score,
                landmarks.stream().map(p -> new Point(p.x() + dx, p.y() + dy)).toList());
    }
}
