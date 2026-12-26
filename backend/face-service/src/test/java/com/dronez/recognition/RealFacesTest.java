package com.dronez.recognition;

import static org.assertj.core.api.Assertions.assertThat;

import com.dronez.common.event.FaceSample;
import com.dronez.common.model.Detection;
import com.dronez.common.model.DeviceMessage;
import com.dronez.common.model.DroneRole;
import com.dronez.common.model.FaceStatus;
import com.dronez.common.model.GeoPosition;
import com.dronez.common.model.Gimbal;
import com.dronez.common.model.ReviewStatus;
import com.dronez.common.model.Sighting;
import com.dronez.data.face.GalleryHit;
import com.dronez.face.FaceEngine;
import com.dronez.face.FaceModels;
import com.dronez.face.OnnxFaceEngine;
import com.dronez.face.Pictures;
import com.dronez.face.RgbImage;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIf;

/** The whole sample, enhance and match path with the real models, at the default settings. */
class RealFacesTest {
    private static final Path MODELS = Path.of("../models");
    private static final Path SAMPLES = Path.of("../../apps/server/sample");
    private static final FaceProperties DEFAULTS = new FaceProperties(0.45, 32, 20, 2);

    static boolean canRun() {
        return FaceModels.installed(MODELS) && Files.exists(SAMPLES.resolve("walkout.jpg"));
    }

    private static byte[] photo(String name) throws IOException {
        return Files.readAllBytes(SAMPLES.resolve(name + ".jpg"));
    }

    @Test
    @EnabledIf("canRun")
    void matchesOnlyTheEnrolledPersonInACrowd() throws Exception {
        Processors processors = new Processors(DEFAULTS);
        try (OnnxFaceEngine engine = new OnnxFaceEngine(MODELS, 2)) {
            RgbImage enrolled = Pictures.decode(photo("enrol"), 1920, Pictures.PHOTO_PIXELS);
            float[] reference = engine.embed(enrolled, engine.detect(enrolled).getFirst().landmarks());
            List<Detection> flight = lookThreeTimes(engine, processors, reference, photo("flight"));
            assertThat(flight).hasSize(1);
            assertThat(matches(flight)).isEqualTo(1);
            List<Detection> crew = lookThreeTimes(engine, processors, reference, photo("walkout"));
            assertThat(crew.size()).isGreaterThan(5);
            assertThat(matches(crew)).isEqualTo(1);
        } finally {
            processors.destroy();
        }
    }

    private static long matches(List<Detection> faces) {
        return faces.stream().filter(d -> d.face() != null && d.face().status() == FaceStatus.MATCH).count();
    }

    private static List<Detection> lookThreeTimes(FaceEngine engine, Processors processors, float[] reference, byte[] jpeg) {
        FacePipeline pipeline = new FacePipeline("UAV-01", 1, engine, processors, DEFAULTS,
                v -> Optional.of(new GalleryHit("WL-1", "Test", FaceEngine.cosine(reference, v))), m -> sighting());
        FaceSample sample = new FaceSample(System.currentTimeMillis(), new DeviceMessage.Telemetry(new GeoPosition(17.4, 78.4, 30.0),
                1.0, 1.0, 80.0, DroneRole.ACTIVE, new Gimbal(45.0, 0.0), 0.0, null, null, 84.0), jpeg);
        pipeline.look(sample);
        pipeline.look(sample);
        return pipeline.look(sample);
    }

    private static Sighting sighting() {
        return new Sighting(UUID.randomUUID(), "site", "UAV-01", "WL-1", "Test", 0.8, 3, ReviewStatus.PENDING, 0, 0, null, null, null);
    }
}
