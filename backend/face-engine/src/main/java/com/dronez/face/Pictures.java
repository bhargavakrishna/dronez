package com.dronez.face;

import com.drew.imaging.ImageProcessingException;
import com.drew.imaging.jpeg.JpegMetadataReader;
import com.drew.metadata.MetadataException;
import com.drew.metadata.exif.ExifIFD0Directory;
import java.awt.image.BufferedImage;
import java.awt.image.DataBufferByte;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageInputStream;
import javax.imageio.stream.MemoryCacheImageInputStream;
import javax.imageio.stream.MemoryCacheImageOutputStream;

/** Reads and writes picture files. Only JPEG, PNG and WebP: every other format is needless attack surface. */
public final class Pictures {
    /** Refuses decompression bombs: a small file can claim enormous dimensions. */
    public static final long PHOTO_PIXELS = 40_000_000;
    /** 4K, with some room. Drone pictures are read many at a time, so they get far less. */
    public static final long FRAME_PIXELS = 4096 * 2304;

    private Pictures() {}

    public static class UnreadableException extends RuntimeException {
        UnreadableException(String message, Throwable cause) {
            super(message, cause);
        }
    }

    /**
     * Upright, and no larger than {@code maxSide} on its longest side.
     *
     * @param maxPixels a file with more is refused unread
     */
    public static RgbImage decode(byte[] file, int maxSide, long maxPixels) {
        String format = formatOf(file);
        try {
            RgbImage image = toRgb(read(file, format, maxPixels));
            RgbImage upright = "jpeg".equals(format) ? turn(image, orientation(file)) : image;
            double scale = Math.min(1, (double) maxSide / Math.max(upright.width(), upright.height()));
            return Resampler.resize(upright, scaled(upright.width(), scale), scaled(upright.height(), scale));
        } catch (IOException | RuntimeException e) {
            throw new UnreadableException("Unreadable picture", e);
        }
    }

    static int scaled(int side, double scale) {
        return Math.max(1, (int) Math.round(side * scale));
    }

    private static String formatOf(byte[] f) {
        if (f.length > 12) {
            if ((f[0] & 0xff) == 0xff && (f[1] & 0xff) == 0xd8) return "jpeg";
            if ((f[0] & 0xff) == 0x89 && f[1] == 'P' && f[2] == 'N' && f[3] == 'G') return "png";
            String head = new String(f, 0, 12, StandardCharsets.ISO_8859_1);
            if (head.startsWith("RIFF") && head.endsWith("WEBP")) return "webp";
        }
        throw new UnreadableException("Unsupported picture format", null);
    }

    private static BufferedImage read(byte[] file, String format, long maxPixels) throws IOException {
        ImageReader reader = ImageIO.getImageReadersByFormatName(format).next();
        try (ImageInputStream in = new MemoryCacheImageInputStream(new ByteArrayInputStream(file))) {
            reader.setInput(in, true, true);
            if ((long) reader.getWidth(0) * reader.getHeight(0) > maxPixels) throw new IOException("Picture is too large");
            return reader.read(0);
        } finally {
            reader.dispose();
        }
    }

    private static RgbImage toRgb(BufferedImage image) {
        int w = image.getWidth();
        int h = image.getHeight();
        byte[] out = new byte[w * h * 3];
        if (image.getType() == BufferedImage.TYPE_3BYTE_BGR && image.getRaster().getParent() == null
                && image.getRaster().getDataBuffer() instanceof DataBufferByte buffer && buffer.getData().length == out.length) {
            byte[] bgr = buffer.getData();
            for (int i = 0; i < out.length; i += 3) {
                out[i] = bgr[i + 2];
                out[i + 1] = bgr[i + 1];
                out[i + 2] = bgr[i];
            }
            return new RgbImage(out, w, h);
        }
        int[] argb = image.getRGB(0, 0, w, h, null, 0, w);
        for (int i = 0; i < argb.length; i++) {
            out[i * 3] = (byte) (argb[i] >> 16);
            out[i * 3 + 1] = (byte) (argb[i] >> 8);
            out[i * 3 + 2] = (byte) argb[i];
        }
        return new RgbImage(out, w, h);
    }

    /** EXIF orientation, 1 to 8. Phones store sideways pictures with a note saying which way is up. */
    private static int orientation(byte[] jpeg) throws IOException {
        try {
            ExifIFD0Directory exif = JpegMetadataReader.readMetadata(new ByteArrayInputStream(jpeg)).getFirstDirectoryOfType(ExifIFD0Directory.class);
            return exif != null && exif.containsTag(ExifIFD0Directory.TAG_ORIENTATION) ? exif.getInt(ExifIFD0Directory.TAG_ORIENTATION) : 1;
        } catch (ImageProcessingException | MetadataException e) {
            return 1;
        }
    }

    static RgbImage turn(RgbImage in, int orientation) {
        if (orientation < 2 || orientation > 8) return in;
        int w = in.width();
        int h = in.height();
        boolean sideways = orientation >= 5;
        int width = sideways ? h : w;
        int height = sideways ? w : h;
        byte[] out = new byte[in.data().length];
        for (int y = 0; y < height; y++) {
            for (int x = 0; x < width; x++) {
                int sx = switch (orientation) {
                    case 2, 3 -> w - 1 - x;
                    case 4 -> x;
                    case 5, 6 -> y;
                    default -> w - 1 - y;
                };
                int sy = switch (orientation) {
                    case 2 -> y;
                    case 3, 4 -> h - 1 - y;
                    case 5, 8 -> x;
                    default -> h - 1 - x;
                };
                System.arraycopy(in.data(), (sy * w + sx) * 3, out, (y * width + x) * 3, 3);
            }
        }
        return new RgbImage(out, width, height);
    }

    public static byte[] jpeg(RgbImage image, float quality) {
        BufferedImage out = new BufferedImage(image.width(), image.height(), BufferedImage.TYPE_3BYTE_BGR);
        byte[] bgr = ((DataBufferByte) out.getRaster().getDataBuffer()).getData();
        for (int i = 0; i < bgr.length; i += 3) {
            bgr[i] = image.data()[i + 2];
            bgr[i + 1] = image.data()[i + 1];
            bgr[i + 2] = image.data()[i];
        }
        ImageWriter writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (var stream = new MemoryCacheImageOutputStream(bytes)) {
            ImageWriteParam param = writer.getDefaultWriteParam();
            param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            param.setCompressionQuality(quality);
            writer.setOutput(stream);
            writer.write(null, new IIOImage(out, null, null), param);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        } finally {
            writer.dispose();
        }
        return bytes.toByteArray();
    }
}
