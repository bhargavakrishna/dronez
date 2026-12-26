package com.dronez.face;

import java.util.Arrays;

/** Lanczos-3 resize. When shrinking, the filter widens so that small faces are averaged, not skipped over. */
final class Resampler {
    private static final int LOBES = 3;

    private Resampler() {}

    /** For each output position: the first source position, and the weights from there on. */
    private record Weights(int[] first, float[][] factors) {

        static Weights of(int from, int to) {
            double ratio = (double) from / to;
            double stretch = Math.max(1, ratio);
            double reach = LOBES * stretch;
            int[] first = new int[to];
            float[][] factors = new float[to][];
            for (int i = 0; i < to; i++) {
                double center = (i + 0.5) * ratio - 0.5;
                int start = Math.max(0, (int) Math.ceil(center - reach));
                int end = Math.min(from - 1, (int) Math.floor(center + reach));
                float[] w = new float[end - start + 1];
                double sum = 0;
                for (int s = start; s <= end; s++) sum += lanczos((s - center) / stretch);
                for (int s = start; s <= end; s++) w[s - start] = (float) (lanczos((s - center) / stretch) / sum);
                first[i] = start;
                factors[i] = w;
            }
            return new Weights(first, factors);
        }

        private static double lanczos(double x) {
            if (x == 0) return 1;
            if (Math.abs(x) >= LOBES) return 0;
            double p = Math.PI * x;
            return LOBES * Math.sin(p) * Math.sin(p / LOBES) / (p * p);
        }
    }

    static RgbImage resize(RgbImage image, int width, int height) {
        if (image.width() == width && image.height() == height) return image;
        return new RgbImage(rows(columns(image, width), width, image.height(), height), width, height);
    }

    private static float[] columns(RgbImage in, int width) {
        Weights weights = Weights.of(in.width(), width);
        byte[] src = in.data();
        float[] out = new float[width * in.height() * 3];
        for (int y = 0; y < in.height(); y++) {
            int row = y * in.width() * 3;
            int o = y * width * 3;
            for (int x = 0; x < width; x++, o += 3) {
                float[] w = weights.factors[x];
                int s = row + weights.first[x] * 3;
                float r = 0;
                float g = 0;
                float b = 0;
                for (float f : w) {
                    r += f * (src[s] & 0xff);
                    g += f * (src[s + 1] & 0xff);
                    b += f * (src[s + 2] & 0xff);
                    s += 3;
                }
                out[o] = r;
                out[o + 1] = g;
                out[o + 2] = b;
            }
        }
        return out;
    }

    private static byte[] rows(float[] in, int width, int fromHeight, int height) {
        Weights weights = Weights.of(fromHeight, height);
        int stride = width * 3;
        byte[] out = new byte[stride * height];
        float[] line = new float[stride];
        for (int y = 0; y < height; y++) {
            Arrays.fill(line, 0);
            int s = weights.first[y] * stride;
            for (float f : weights.factors[y]) {
                for (int i = 0; i < stride; i++) line[i] += f * in[s + i];
                s += stride;
            }
            for (int i = 0; i < stride; i++) out[y * stride + i] = clamp(line[i]);
        }
        return out;
    }

    static byte clamp(float v) {
        return (byte) Math.clamp(Math.round(v), 0, 255);
    }
}
