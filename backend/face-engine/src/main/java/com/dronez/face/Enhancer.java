package com.dronez.face;

/** Contrast stretch and sharpening on brightness only, so colours do not shift. */
final class Enhancer {
    private static final double LOW = 0.01;
    private static final double HIGH = 0.99;
    /** Gaussian, sigma 1.1. */
    private static final float[] BLUR = gaussian(1.1, 3);
    /** Fine detail below this many brightness steps is sharpened less, so noise is not. */
    private static final float FLAT = 5;
    private static final float MAX_BRIGHTER = 25;
    private static final float MAX_DARKER = 50;

    private Enhancer() {}

    static RgbImage enhance(RgbImage in) {
        float[] before = luma(in);
        float[] light = stretch(before);
        float[] blurred = blur(light, in.width(), in.height());
        byte[] out = new byte[in.data().length];
        for (int i = 0; i < light.length; i++) {
            float change = light[i] + sharpen(light[i] - blurred[i]) - before[i];
            for (int c = 0; c < 3; c++) out[i * 3 + c] = Resampler.clamp((in.data()[i * 3 + c] & 0xff) + change);
        }
        return new RgbImage(out, in.width(), in.height());
    }

    private static float sharpen(float detail) {
        float size = Math.abs(detail);
        float boost = size < FLAT ? size : FLAT + (size - FLAT) * 2;
        return detail > 0 ? Math.min(boost, MAX_BRIGHTER) : -Math.min(boost, MAX_DARKER);
    }

    private static float[] luma(RgbImage in) {
        float[] out = new float[in.width() * in.height()];
        for (int i = 0; i < out.length; i++) {
            out[i] = 0.299f * (in.data()[i * 3] & 0xff) + 0.587f * (in.data()[i * 3 + 1] & 0xff) + 0.114f * (in.data()[i * 3 + 2] & 0xff);
        }
        return out;
    }

    private static float[] stretch(float[] luma) {
        int[] histogram = new int[256];
        for (float v : luma) histogram[Math.clamp(Math.round(v), 0, 255)]++;
        int low = percentile(histogram, luma.length * LOW);
        int high = percentile(histogram, luma.length * HIGH);
        // An almost even picture has no contrast to stretch, only noise.
        if (high - low < 2) return luma.clone();
        float[] out = new float[luma.length];
        for (int i = 0; i < out.length; i++) out[i] = Math.clamp((luma[i] - low) * 255 / (high - low), 0f, 255f);
        return out;
    }

    private static int percentile(int[] histogram, double target) {
        int seen = 0;
        for (int v = 0; v < 256; v++) {
            seen += histogram[v];
            if (seen > target) return v;
        }
        return 255;
    }

    private static float[] blur(float[] in, int width, int height) {
        return pass(pass(in, width, height, 1, 0), width, height, 0, 1);
    }

    private static float[] pass(float[] in, int width, int height, int dx, int dy) {
        int reach = BLUR.length / 2;
        float[] out = new float[in.length];
        for (int y = 0; y < height; y++) {
            for (int x = 0; x < width; x++) {
                float sum = 0;
                for (int k = -reach; k <= reach; k++) {
                    int sx = Math.clamp(x + (long) k * dx, 0, width - 1);
                    int sy = Math.clamp(y + (long) k * dy, 0, height - 1);
                    sum += BLUR[k + reach] * in[sy * width + sx];
                }
                out[y * width + x] = sum;
            }
        }
        return out;
    }

    private static float[] gaussian(double sigma, int reach) {
        float[] k = new float[reach * 2 + 1];
        double sum = 0;
        for (int i = -reach; i <= reach; i++) sum += Math.exp(-i * i / (2 * sigma * sigma));
        for (int i = -reach; i <= reach; i++) k[i + reach] = (float) (Math.exp(-i * i / (2 * sigma * sigma)) / sum);
        return k;
    }
}
