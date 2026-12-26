package com.dronez.face;

import com.dronez.face.RgbImage.Region;

/**
 * Cuts a face out and cleans it up: enlarge, stretch contrast, sharpen. Every pixel comes from what the camera saw.
 * Generative "face restoration" is deliberately not used: it invents plausible features, which would make a stranger
 * look like the person on the watchlist.
 *
 * @param original exactly what the camera saw, JPEG
 * @param enhanced the cleaned-up version, JPEG
 */
public record FaceCrops(byte[] original, byte[] enhanced) {
    private static final double ENHANCED_FACE_PX = 256;
    private static final double MAX_ENLARGEMENT = 4;
    private static final double MARGIN = 0.45;

    public static Region region(RgbImage img, FaceBox box) {
        double side = box.longestSide() * (1 + MARGIN * 2);
        int left = Math.clamp((int) Math.floor(box.x() + box.w() / 2 - side / 2), 0, img.width() - 1);
        int top = Math.clamp((int) Math.floor(box.y() + box.h() / 2 - side / 2), 0, img.height() - 1);
        int size = (int) Math.ceil(side);
        return new Region(left, top, Math.clamp(size, 1, img.width() - left), Math.clamp(size, 1, img.height() - top));
    }

    public static FaceCrops of(RgbImage img, FaceBox box) {
        RgbImage crop = img.crop(region(img, box));
        double factor = Math.clamp(ENHANCED_FACE_PX / box.longestSide(), 1, MAX_ENLARGEMENT);
        RgbImage large = Resampler.resize(crop, Pictures.scaled(crop.width(), factor), Pictures.scaled(crop.height(), factor));
        // No denoise filter: it was measured to erase the detail that matching needs on small faces.
        return new FaceCrops(Pictures.jpeg(crop, 0.92f), Pictures.jpeg(Enhancer.enhance(large), 0.9f));
    }

    /** The photo kept for an enrolled person: only the face, without the rest of the picture or its metadata. */
    public static byte[] enrolmentPhoto(RgbImage img, FaceBox box) {
        RgbImage crop = img.crop(region(img, box));
        double scale = Math.min(1, 400.0 / crop.width());
        return Pictures.jpeg(Resampler.resize(crop, Pictures.scaled(crop.width(), scale), Pictures.scaled(crop.height(), scale)), 0.88f);
    }
}
