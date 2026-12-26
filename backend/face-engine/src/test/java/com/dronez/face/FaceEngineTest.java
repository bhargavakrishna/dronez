package com.dronez.face;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.atomic.AtomicInteger;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class FaceEngineTest {
    private static byte[] file(int w, int h, Color color, String format) throws Exception {
        BufferedImage image = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        g.setColor(color);
        g.fillRect(0, 0, w, h);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(image, format, out);
        return out.toByteArray();
    }

    private static List<List<FaceBox>> oneByOne(List<Callable<List<FaceBox>>> work) {
        return work.stream().map(w -> {
            try {
                return w.call();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        }).toList();
    }

    @Test
    void readsOnlyJpegPngAndWebp() throws Exception {
        assertThat(Pictures.decode(file(640, 480, Color.RED, "jpeg"), 1920, Pictures.PHOTO_PIXELS).width()).isEqualTo(640);
        assertThat(Pictures.decode(file(2000, 1000, Color.RED, "png"), 500, Pictures.PHOTO_PIXELS)).extracting(RgbImage::width, RgbImage::height).containsExactly(500, 250);
        assertThatThrownBy(() -> Pictures.decode(file(9, 9, Color.RED, "gif"), 99, Pictures.PHOTO_PIXELS)).hasMessageContaining("format");
        assertThatThrownBy(() -> Pictures.decode("<svg xmlns='http://www.w3.org/2000/svg'/>".getBytes(), 99, Pictures.PHOTO_PIXELS)).hasMessageContaining("format");
        assertThatThrownBy(() -> Pictures.decode(new byte[] {(byte) 0xff, (byte) 0xd8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0}, 99, Pictures.PHOTO_PIXELS))
                .isInstanceOf(Pictures.UnreadableException.class);
    }

    /** 1x1 WebP: proves the reader is there. */
    @Test
    void readsWebp() {
        byte[] webp = java.util.Base64.getDecoder().decode("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA");
        assertThat(Pictures.decode(webp, 99, Pictures.PHOTO_PIXELS).width()).isEqualTo(1);
    }

    @Test
    void turnsSidewaysPhonePhotosUpright() {
        // Two pixels side by side, 1 then 2; orientation 6 means "turn a quarter clockwise": 1 ends on top.
        RgbImage in = new RgbImage(new byte[] {1, 1, 1, 2, 2, 2}, 2, 1);
        assertThat(Pictures.turn(in, 6)).extracting(RgbImage::width, RgbImage::height).containsExactly(1, 2);
        assertThat(Pictures.turn(in, 6).data()[0]).isEqualTo((byte) 1);
        assertThat(Pictures.turn(in, 8).data()[0]).isEqualTo((byte) 2);
        assertThat(Pictures.turn(in, 3).data()[0]).isEqualTo((byte) 2);
        assertThat(Pictures.turn(in, 1)).isSameAs(in);
    }

    @Test
    void resizingKeepsAnEvenPictureEven() {
        byte[] grey = new byte[300 * 200 * 3];
        Arrays.fill(grey, (byte) 100);
        for (int[] size : new int[][] {{77, 50}, {900, 640}}) {
            assertThat(Resampler.resize(new RgbImage(grey, 300, 200), size[0], size[1]).data()).containsOnly(100);
        }
    }

    @Test
    void enhancingStretchesContrastWithoutInventingAnything() {
        byte[] even = new byte[30 * 30 * 3];
        Arrays.fill(even, (byte) 90);
        assertThat(Enhancer.enhance(new RgbImage(even, 30, 30)).data()).containsOnly(90);
        byte[] dull = new byte[30 * 30 * 3];
        for (int i = 0; i < dull.length; i++) dull[i] = (byte) (i / 3 % 30 < 15 ? 100 : 130);
        RgbImage out = Enhancer.enhance(new RgbImage(dull, 30, 30));
        assertThat(out.at(2, 15, 0)).isLessThan(5);
        assertThat(out.at(27, 15, 0)).isGreaterThan(250);
    }

    @Test
    void decodesDetectorOutputIntoSourcePixelsAndDropsDuplicates() {
        Map<String, float[]> out = new HashMap<>();
        for (int s : YuNet.STRIDES) {
            int cells = (YuNet.SIZE / s) * (YuNet.SIZE / s);
            Map.of("cls_", 1, "obj_", 1, "bbox_", 4, "kps_", 10).forEach((name, n) -> out.put(name + s, new float[cells * n]));
        }
        for (int i : new int[] {21, 22}) {
            out.get("cls_32")[i] = 1;
            out.get("obj_32")[i] = 1;
            out.get("bbox_32")[i * 4 + 2] = (float) Math.log(4);
            out.get("bbox_32")[i * 4 + 3] = (float) Math.log(4);
        }
        List<FaceBox> faces = YuNet.decode(out::get, 0.5);
        assertThat(faces).hasSize(1);
        assertThat(faces.getFirst().x()).isCloseTo(64 - 128, within(0.01)); // cell (1,1), stride 32, scale 0.5
        assertThat(faces.getFirst().w()).isCloseTo(256, within(0.01));
    }

    @Test
    void recoversAKnownRotationScaleAndShift() {
        List<Point> from = List.of(new Point(0, 0), new Point(10, 0), new Point(0, 10));
        List<Point> to = from.stream().map(p -> new Point(-2 * p.y() + 5, 2 * p.x() + 7)).toList();
        Alignment m = Alignment.fit(from, to);
        assertThat(new double[] {m.a(), m.b(), m.tx(), m.ty()}).containsExactly(new double[] {0, 2, 5, 7}, within(1e-6));
        Point same = new Point(1, 1);
        assertThatThrownBy(() -> Alignment.fit(List.of(same, same, same), to)).hasMessageContaining("degenerate");
    }

    @Test
    void putsTheEyesWhereTheModelExpectsThem() {
        byte[] data = new byte[200 * 200 * 3];
        Arrays.fill(data, (60 * 200 + 60) * 3, (60 * 200 + 60) * 3 + 3, (byte) 255);
        RgbImage out = Alignment.align(new RgbImage(data, 200, 200), List.of(new Point(60, 60), new Point(95, 60),
                new Point(77.6, 80), new Point(63, 100.5), new Point(92, 100.5)));
        int best = 0;
        for (int i = 0; i < 112 * 112; i++) if ((out.data()[i * 3] & 0xff) > (out.data()[best * 3] & 0xff)) best = i;
        assertThat(best % 112).isCloseTo(38, within(1));
        assertThat(best / 112).isCloseTo(52, within(1));
    }

    @ParameterizedTest
    @CsvSource({"640,360,24,1", "1280,720,32,1", "1920,1080,24,9"})
    void looksAtTilesOnlyWhenShrinkingWouldHideAFace(int w, int h, int minFace, int expected) {
        AtomicInteger looks = new AtomicInteger();
        FaceEngine counting = engine(image -> {
            looks.incrementAndGet();
            return List.of();
        });
        Tiles.detect(counting, new RgbImage(new byte[w * h * 3], w, h), minFace, FaceEngineTest::oneByOne);
        assertThat(looks.get()).isEqualTo(expected);
    }

    /** The stand-in detector finds one 20 px face around the only bright pixel, and only at full size. */
    @Test
    void findsASmallFaceOnceWhereverItIs() {
        for (int[] at : new int[][] {{100, 100}, {570, 570}, {1900, 1060}}) {
            byte[] data = new byte[1920 * 1080 * 3];
            data[(at[1] * 1920 + at[0]) * 3] = (byte) 255;
            FaceEngine small = engine(image -> {
                if (image.width() > 640) return List.of();
                for (int i = 0; i < image.width() * image.height(); i++) {
                    if (image.data()[i * 3] != 0) return List.of(new FaceBox(i % image.width() - 10, i / image.width() - 10, 20, 20, 0.9, List.of()));
                }
                return List.of();
            });
            List<FaceBox> found = Tiles.detect(small, new RgbImage(data, 1920, 1080), 20, FaceEngineTest::oneByOne);
            assertThat(found).singleElement().satisfies(b -> assertThat(new double[] {b.x() + 10, b.y() + 10}).containsExactly(at[0], at[1]));
        }
    }

    @Test
    void usesTheFaceACropWasMadeForNotAClearerNeighbour() {
        RgbImage image = new RgbImage(new byte[400 * 400 * 3], 400, 400);
        FaceReader.Spot spot = new FaceReader.Spot(0.5, 0.5, 0.5);
        FaceBox own = new FaceBox(105, 98, 200, 200, 0.7, List.of());
        FaceBox other = new FaceBox(260, 90, 200, 200, 0.99, List.of());
        assertThat(FaceReader.faceAt(List.of(other, own), image, spot)).contains(own);
        assertThat(FaceReader.faceAt(List.of(other), image, spot)).isEmpty();
    }

    @Test
    void asksMoreOfSmallFaces() {
        assertThat(Tiles.matchThreshold(0.45, 30)).isCloseTo(0.55, within(1e-9));
        assertThat(Tiles.matchThreshold(0.45, 60)).isEqualTo(0.45);
        assertThat(Tiles.matchThreshold(0.9, 30)).isEqualTo(0.95);
    }

    private static FaceEngine engine(java.util.function.Function<RgbImage, List<FaceBox>> detect) {
        return new FaceEngine() {
            @Override
            public List<FaceBox> detect(RgbImage image) {
                return detect.apply(image);
            }

            @Override
            public float[] embed(RgbImage image, List<Point> landmarks) {
                throw new UnsupportedOperationException();
            }
        };
    }

    @Test
    void refusesADronePictureThatWouldTakeTooMuchMemory() {
        byte[] huge = Pictures.jpeg(new RgbImage(new byte[4000 * 3000 * 3], 4000, 3000), 0.5f);
        assertThat(huge.length).isLessThan(1024 * 1024);
        assertThatThrownBy(() -> Pictures.decode(huge, 1920, Pictures.FRAME_PIXELS)).isInstanceOf(Pictures.UnreadableException.class);
        assertThat(Pictures.decode(huge, 1920, Pictures.PHOTO_PIXELS).width()).isEqualTo(1920);
    }
}
