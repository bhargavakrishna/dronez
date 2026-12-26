package com.dronez.face;

/** Plain pixels, three bytes each. Treated as read-only once made. */
public record RgbImage(byte[] data, int width, int height) {

    public record Region(int left, int top, int width, int height) {}

    public RgbImage {
        if (data.length != width * height * 3) throw new IllegalArgumentException("Picture size does not match its data");
    }

    int at(int x, int y, int channel) {
        return data[(y * width + x) * 3 + channel] & 0xff;
    }

    public RgbImage crop(Region r) {
        byte[] out = new byte[r.width() * r.height() * 3];
        for (int y = 0; y < r.height(); y++) {
            System.arraycopy(data, ((r.top() + y) * width + r.left()) * 3, out, y * r.width() * 3, r.width() * 3);
        }
        return new RgbImage(out, r.width(), r.height());
    }

    /** Top left corner of a larger black picture. */
    RgbImage pad(int toWidth, int toHeight) {
        byte[] out = new byte[toWidth * toHeight * 3];
        for (int y = 0; y < height; y++) System.arraycopy(data, y * width * 3, out, y * toWidth * 3, width * 3);
        return new RgbImage(out, toWidth, toHeight);
    }
}
