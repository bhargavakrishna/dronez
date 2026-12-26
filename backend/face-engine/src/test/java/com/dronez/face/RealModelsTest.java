package com.dronez.face;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIf;

/** The real models. The photo test also needs the public-domain NASA photos from {@code npm run dev:sample}. */
@EnabledIf("hasModels")
class RealModelsTest {
    private static final Path MODELS = Path.of("../models");
    private static final Path SAMPLES = Path.of("../../apps/server/sample");

    static boolean hasModels() {
        return FaceModels.installed(MODELS);
    }

    static boolean hasPhotos() {
        return hasModels() && Files.exists(SAMPLES.resolve("walkout.jpg"));
    }

    @Test
    void findNobodyInAnEmptyPicture() throws Exception {
        try (OnnxFaceEngine engine = new OnnxFaceEngine(MODELS, 2)) {
            assertThat(engine.detect(new RgbImage(new byte[320 * 240 * 3], 320, 240))).isEmpty();
        }
    }

    @Test
    @EnabledIf("hasPhotos")
    void tellThePersonFromThePeopleAroundThem() throws Exception {
        try (OnnxFaceEngine engine = new OnnxFaceEngine(MODELS, 2)) {
            RgbImage enrolled = photo("enrol");
            float[] reference = engine.embed(enrolled, engine.detect(enrolled).getFirst().landmarks());
            RgbImage flight = photo("flight");
            // Before enhancement. The Node version of this engine scores 0.647 and 0.450 on the same photos.
            assertThat(scores(engine, flight, reference)).singleElement().satisfies(s -> assertThat(s).isCloseTo(0.647, within(0.01)));
            List<Double> crew = scores(engine, photo("walkout"), reference).stream().sorted(Comparator.reverseOrder()).toList();
            assertThat(crew.size()).isGreaterThan(5);
            assertThat(crew.getFirst()).isCloseTo(0.450, within(0.01));
            assertThat(crew.get(1)).isLessThan(0.15);
        }
    }

    private static RgbImage photo(String name) throws IOException {
        return Pictures.decode(Files.readAllBytes(SAMPLES.resolve(name + ".jpg")), 1920, Pictures.PHOTO_PIXELS);
    }

    private static List<Double> scores(FaceEngine engine, RgbImage image, float[] reference) {
        return engine.detect(image).stream().filter(f -> f.longestSide() >= 24)
                .map(f -> FaceEngine.cosine(reference, engine.embed(image, f.landmarks()))).toList();
    }
}
