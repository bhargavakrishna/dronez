package com.dronez.recognition;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

import com.dronez.common.Geo;
import com.dronez.common.Json;
import com.dronez.common.event.FaceSample;
import com.dronez.common.model.Detection;
import com.dronez.common.model.DeviceMessage;
import com.dronez.common.model.DroneRole;
import com.dronez.common.model.FaceStatus;
import com.dronez.common.model.GeoPosition;
import com.dronez.common.model.Gimbal;
import com.dronez.common.model.LatLon;
import com.dronez.common.model.ReviewStatus;
import com.dronez.common.model.Severity;
import com.dronez.common.model.Sighting;
import com.dronez.data.face.GalleryHit;
import com.dronez.data.face.Match;
import com.dronez.face.FaceBox;
import com.dronez.face.FaceEngine;
import com.dronez.face.Pictures;
import com.dronez.face.Point;
import com.dronez.face.RgbImage;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

class RecognitionTest {
    private static final FaceProperties SETTINGS = new FaceProperties(0.45, 32, 20, 2);

    private static FaceBox box(double x, double nose) {
        return new FaceBox(x, 0, 100, 100, 1, List.of(new Point(x + 30, 30), new Point(x + 70, 30), new Point(x + nose, 50),
                new Point(x + 35, 75), new Point(x + 65, 75)));
    }

    private static Look look(String subject, double similarity, double quality) {
        return new Look(quality, subject == null ? null : new GalleryHit(subject, "L", similarity), null);
    }

    private static List<Look> looks(String... subjects) {
        return Arrays.stream(subjects).map(s -> look(s, 0.7, 0.5)).toList();
    }

    private static DeviceMessage.Telemetry telemetry(double alt, double heading, double pitch, double yaw) {
        return new DeviceMessage.Telemetry(new GeoPosition(12.0, 77.0, alt), 1.0, 1.0, 80.0, DroneRole.ACTIVE, new Gimbal(pitch, yaw), heading, null, null, 84.0);
    }

    @Test
    void needsThreeAgreeingLooksAboveTheThreshold() {
        assertThat(Verdict.of(looks("A", "A"), 0.45)).isEmpty();
        assertThat(Verdict.of(looks(null, null, null), 0.45)).isEmpty();
        assertThat(Verdict.of(looks("A", "A", "A"), 0.45)).hasValueSatisfying(v -> assertThat(v.matched()).isTrue());
        assertThat(Verdict.of(List.of(look("A", 0.3, 1), look("A", 0.3, 1), look("A", 0.4, 1)), 0.45).orElseThrow().matched()).isFalse();
        assertThat(Verdict.of(looks("A", "A", "A", "B", "B", "C"), 0.45).orElseThrow().matched()).isFalse();
    }

    @Test
    void keepsTheBestEightLooks() {
        List<Look> kept = IntStream.range(0, 12).mapToObj(i -> look("A", 0.5, i / 12.0)).reduce(List.<Look>of(), Look::add, (a, b) -> b);
        assertThat(kept).hasSize(8);
        assertThat(kept.getLast().quality()).isCloseTo(4 / 12.0, within(1e-9));
        assertThat(Look.rate(box(0, 50))).isGreaterThan(Look.rate(box(0, 68)));
    }

    @Test
    void doesNotSwapTwoPeopleWhoCrossPaths() {
        Function<double[], Track> track = v -> new Track((int) v[0], box(v[1], 50), new float[] {(float) v[2], (float) v[3]}, 0, 0, List.of(), null, null, null, null, 0, 0, 0, true);
        List<Track> tracks = List.of(track.apply(new double[] {1, 0, 1, 0}), track.apply(new double[] {2, 200, 0, 1}));
        assertThat(Track.continuedBy(tracks, box(200, 50), new float[] {1, 0}).orElseThrow().number()).isEqualTo(1);
        assertThat(Track.continuedBy(tracks, box(0, 50), new float[] {-1, 0})).isEmpty();
    }

    @Test
    void estimatesWhereAPersonStands() {
        LatLon drone = new LatLon(12.0, 77.0);
        LatLon north = GroundPosition.of(telemetry(30, 0, 45, 0), 0.5, 0.5, 4 / 3.0);
        assertThat(Geo.distanceM(drone, north)).isCloseTo(30, within(0.5));
        assertThat(north.lat()).isGreaterThan(12);
        LatLon east = GroundPosition.of(telemetry(30, 0, 45, 90), 0.5, 0.5, 4 / 3.0);
        assertThat(east.lon()).isGreaterThan(77);
        assertThat(east.lat()).isCloseTo(12, within(1e-6));
        LatLon right = GroundPosition.of(telemetry(30, 0, 90, 0), 1, 0.5, 4 / 3.0);
        assertThat(Geo.distanceM(drone, right)).isCloseTo(30 * Math.tan(Math.toRadians(42)), within(0.5));
        assertThat(GroundPosition.of(telemetry(30, 0, 10, 0), 0.5, 0, 4 / 3.0)).isNull();
        assertThat(GroundPosition.of(telemetry(0, 0, 45, 0), 0.5, 0.5, 4 / 3.0)).isNull();
    }

    /** Full-size pictures that are not green contain one face. */
    private static final FaceEngine ENGINE = new FaceEngine() {
        @Override
        public List<FaceBox> detect(RgbImage image) {
            if (image.width() != 640 || (image.data()[1] & 0xff) > 200) return List.of();
            return List.of(new FaceBox(260, 160, 120, 140, 0.95, List.of(new Point(290, 210), new Point(350, 210), new Point(320, 240), new Point(295, 270), new Point(345, 270))));
        }

        @Override
        public float[] embed(RgbImage image, List<Point> landmarks) {
            return new float[] {1, 0};
        }
    };

    private static FaceSample picture(int r, int g, int b) {
        byte[] data = new byte[640 * 480 * 3];
        for (int i = 0; i < data.length; i += 3) {
            data[i] = (byte) r;
            data[i + 1] = (byte) g;
            data[i + 2] = (byte) b;
        }
        return new FaceSample(0, telemetry(30, 0, 45, 0), Pictures.jpeg(new RgbImage(data, 640, 480), 0.9f));
    }

    private static FacePipeline pipeline(Function<Match, Sighting> recorder) {
        return new FacePipeline("UAV-01", 1, ENGINE, new Processors(SETTINGS), SETTINGS, v -> Optional.of(new GalleryHit("WL-1", "Trespass notice", 0.8)), recorder);
    }

    private static Sighting sighting() {
        return new Sighting(UUID.randomUUID(), "site", "UAV-01", "WL-1", "Trespass notice", 0.8, 3, ReviewStatus.PENDING, 0, 0, null, null, null);
    }

    @Test
    void matchesAfterThreeLooksAndStopsDrawingTheBoxWhenTheFaceIsGone() {
        List<Match> matches = new ArrayList<>();
        FacePipeline p = pipeline(m -> {
            matches.add(m);
            return sighting();
        });
        p.look(picture(255, 0, 0));
        assertThat(p.look(picture(255, 0, 0)).getFirst().face()).isNull();
        Detection seen = p.look(picture(255, 0, 0)).getFirst();
        assertThat(seen.severity()).isEqualTo(Severity.CRITICAL);
        assertThat(seen.face().status()).isEqualTo(FaceStatus.MATCH);
        assertThat(seen.observers().getFirst().bbox()).isNotNull();
        p.look(picture(255, 0, 0));
        assertThat(matches).hasSize(1);
        assertThat(p.look(picture(0, 255, 0)).getFirst().observers().getFirst().bbox()).isNull();
        assertThat(p.detections(System.currentTimeMillis() + 60_000)).isEmpty();
    }

    @Test
    void claimsNoMatchWhenItCouldNotBeStoredAndSurvivesBrokenPictures() {
        FacePipeline p = pipeline(m -> {
            throw new IllegalStateException("subject was deleted");
        });
        List<Detection> last = List.of();
        for (int i = 0; i < 3; i++) last = p.look(picture(255, 0, 0));
        assertThat(last.getFirst().severity()).isEqualTo(Severity.INFO);
        assertThatThrownBy(() -> p.look(new FaceSample(0, telemetry(30, 0, 45, 0), new byte[] {(byte) 0xff, (byte) 0xd8, 0, 0})));
        assertThat(p.detections(System.currentTimeMillis())).hasSize(1);
    }

    @Test
    void asksOpenRouterForZeroRetentionAndNeverRepeatsItsAnswerInErrors() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            byte[] secret = "secret detail".getBytes();
            exchange.sendResponseHeaders(402, secret.length);
            exchange.getResponseBody().write(secret);
            exchange.close();
        });
        server.start();
        try {
            PictureAssessor assessor = new PictureAssessor(new OpenRouterProperties("k", "m", "http://127.0.0.1:" + server.getAddress().getPort()));
            assertThatThrownBy(() -> assessor.assess(new byte[] {1})).hasMessage("OpenRouter returned HTTP 402");
            assertThat(Json.text(assessor.body(new byte[] {1}))).contains("\"zdr\":true", "\"data_collection\":\"deny\"").doesNotContain("temperature");
        } finally {
            server.stop(0);
        }
        assertThat(new OpenRouterProperties("", "m", "x").enabled()).isFalse();
        assertThat(new OpenRouterProperties("secret", "m", "x").toString()).doesNotContain("secret");
    }
}
