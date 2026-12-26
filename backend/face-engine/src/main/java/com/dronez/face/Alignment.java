package com.dronez.face;

import java.util.List;

/** x' = a*x - b*y + tx, y' = b*x + a*y + ty */
record Alignment(double a, double b, double tx, double ty) {
    static final int SIZE = 112;

    /** Where the five landmarks sit in the 112x112 crop the embedding model was trained on. */
    static final List<Point> TEMPLATE = List.of(new Point(38.2946, 51.6963), new Point(73.5318, 51.5014),
            new Point(56.0252, 71.7366), new Point(41.5493, 92.3655), new Point(70.7299, 92.2041));

    /** Least-squares rotation, uniform scale and shift taking {@code from} onto {@code to}. */
    static Alignment fit(List<Point> from, List<Point> to) {
        Point f = mean(from);
        Point t = mean(to);
        double dot = 0;
        double cross = 0;
        double norm = 0;
        for (int i = 0; i < from.size(); i++) {
            double x = from.get(i).x() - f.x();
            double y = from.get(i).y() - f.y();
            double u = to.get(i).x() - t.x();
            double v = to.get(i).y() - t.y();
            dot += x * u + y * v;
            cross += x * v - y * u;
            norm += x * x + y * y;
        }
        if (norm < 1e-6) throw new IllegalArgumentException("Face landmarks are degenerate");
        double a = dot / norm;
        double b = cross / norm;
        return new Alignment(a, b, t.x() - a * f.x() + b * f.y(), t.y() - b * f.x() - a * f.y());
    }

    private static Point mean(List<Point> ps) {
        return new Point(ps.stream().mapToDouble(Point::x).average().orElse(0), ps.stream().mapToDouble(Point::y).average().orElse(0));
    }

    /** Warps the face upright into the standard crop (bilinear; black outside the source). */
    static RgbImage align(RgbImage img, List<Point> landmarks) {
        Alignment m = fit(landmarks, TEMPLATE);
        double det = m.a * m.a + m.b * m.b;
        if (det < 1e-12) throw new IllegalArgumentException("Face landmarks are degenerate");
        byte[] out = new byte[SIZE * SIZE * 3];
        for (int v = 0; v < SIZE; v++) {
            for (int u = 0; u < SIZE; u++) {
                double sx = (m.a * (u - m.tx) + m.b * (v - m.ty)) / det;
                double sy = (-m.b * (u - m.tx) + m.a * (v - m.ty)) / det;
                sample(img, sx, sy, out, (v * SIZE + u) * 3);
            }
        }
        return new RgbImage(out, SIZE, SIZE);
    }

    private static void sample(RgbImage img, double sx, double sy, byte[] out, int o) {
        int x0 = (int) Math.floor(sx);
        int y0 = (int) Math.floor(sy);
        double fx = sx - x0;
        double fy = sy - y0;
        for (int c = 0; c < 3; c++) {
            double top = pixel(img, x0, y0, c) * (1 - fx) + pixel(img, x0 + 1, y0, c) * fx;
            double bottom = pixel(img, x0, y0 + 1, c) * (1 - fx) + pixel(img, x0 + 1, y0 + 1, c) * fx;
            out[o + c] = (byte) Math.round(top * (1 - fy) + bottom * fy);
        }
    }

    private static int pixel(RgbImage img, int x, int y, int c) {
        return x < 0 || y < 0 || x >= img.width() || y >= img.height() ? 0 : img.at(x, y, c);
    }
}
