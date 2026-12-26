package com.dronez.it;

import static com.dronez.it.Cluster.SITE;
import static com.dronez.it.Cluster.picture;
import static com.dronez.it.Cluster.until;
import static org.assertj.core.api.Assertions.assertThat;

import com.dronez.common.Json;
import com.dronez.messaging.FaceBoard;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import tools.jackson.databind.JsonNode;

/** From enrolment to the operator's decision, with the face workers as separate programs. */
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class RecognitionIT {
    private static final List<String> REQUESTS = new CopyOnWriteArrayList<>();
    private static final byte[] RED = picture(255, 0, 0);
    private static final byte[] GREEN = picture(0, 255, 0);
    private static final byte[] BLUE = picture(0, 0, 255);

    private static Cluster cluster;
    private static HttpServer openRouter;
    private static Cluster.Node gateway;
    private static Cluster.Node ingest;
    private static Cluster.Node faces;
    private static String openRouterUrl;
    private static String admin;
    private static String operator;

    @BeforeAll
    static void start() throws Exception {
        openRouter = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        openRouter.createContext("/", exchange -> {
            REQUESTS.add(exchange.getRequestHeaders().getFirst("Authorization") + " " + new String(exchange.getRequestBody().readAllBytes()));
            String answer = Json.text(Map.of("usable", true, "realPerson", true, "issues", List.of("motion blur"), "scene", "Red jacket near a fence"));
            byte[] reply = Json.bytes(Map.of("model", "test/vision", "choices", List.of(Map.of("message", Map.of("content", answer)))));
            exchange.sendResponseHeaders(200, reply.length);
            exchange.getResponseBody().write(reply);
            exchange.close();
        });
        openRouter.start();
        openRouterUrl = "--dronez.open-router.base-url=http://127.0.0.1:" + openRouter.getAddress().getPort();
        cluster = new Cluster();
        gateway = cluster.gateway("--spring.profiles.active=dev");
        ingest = cluster.ingest();
        faces = cluster.faces("--dronez.open-router.api-key=test-key", openRouterUrl);
        admin = cluster.login(gateway, "demo", "admin");
        operator = cluster.login(gateway, "demo", "operator");
    }

    @AfterAll
    static void stop() {
        cluster.close();
        openRouter.stop(0);
    }

    private static int enrol(String token, byte[] photo, Map<String, Object> changes) {
        Map<String, Object> body = new HashMap<>(Map.of("id", "WL-1", "watchlistId", "trespass", "legalBasis", "Trespass notice 12/2026",
                "expiresInDays", 30, "photo", Base64.getEncoder().encodeToString(photo)));
        body.putAll(changes);
        return cluster.post(gateway, "/api/subjects", token, body).status();
    }

    private static JsonNode sightings() {
        return cluster.get(gateway, "/api/sites/" + SITE + "/sightings", operator).json().get("sightings");
    }

    private static JsonNode face(Socket console) {
        JsonNode s = console.last("snapshot");
        if (s == null) return null;
        for (JsonNode d : s.get("detections")) if ("face".equals(d.get("label").asString()) && d.has("face")) return d;
        return null;
    }

    private static JsonNode faceWith(Socket console, String field, String value) {
        return until("a face with " + field + " " + value, () -> {
            JsonNode d = face(console);
            return d != null && value.equals(d.at("/face/" + field).asString("")) ? d : null;
        });
    }

    @Test
    @Order(1)
    void enrolmentIsForAdminsWithAReasonAUsablePhotoAndAnUnusedReference() {
        assertThat(enrol(operator, RED, Map.of())).isEqualTo(403);
        assertThat(enrol(null, RED, Map.of())).isEqualTo(401);
        assertThat(enrol(admin, RED, Map.of("legalBasis", ""))).isEqualTo(400);
        assertThat(enrol(admin, RED, Map.of("photo", "%%%"))).isEqualTo(400);
        assertThat(enrol(admin, "nope".getBytes(), Map.of())).isEqualTo(422);
        assertThat(enrol(admin, GREEN, Map.of())).isEqualTo(422);
        assertThat(enrol(admin, RED, Map.of("watchlistId", "other"))).isEqualTo(404);
        assertThat(enrol(admin, RED, Map.of())).isEqualTo(201);
        assertThat(enrol(admin, RED, Map.of())).isEqualTo(409);
        JsonNode subject = cluster.get(gateway, "/api/subjects", admin).json().at("/subjects/0");
        assertThat(subject.get("watchlistName").asString()).isEqualTo("Trespass notice");
        assertThat(subject.get("createdBy").asString()).isEqualTo("admin");
        assertThat(cluster.get(gateway, "/api/watchlists", admin).json().at("/watchlists/0/subjects").asInt()).isEqualTo(1);
    }

    @Test
    @Order(2)
    void aFaceIsSampledMatchedPushedAssessedAndReviewed() {
        AtomicReference<byte[]> camera = new AtomicReference<>(BLUE);
        try (Socket console = Socket.console(gateway, operator); Socket ignored = Socket.drone(ingest).fly(camera::get)) {
            // A stranger: seen, checked, not stored.
            assertThat(faceWith(console, "status", "no_match").get("severity").asString()).isEqualTo("info");
            assertThat(sightings().isEmpty()).isTrue();

            camera.set(RED);
            JsonNode sighting = until("a sighting", () -> console.last("sighting")).get("sighting");
            String id = sighting.get("id").asString();
            assertThat(sighting.get("subjectId").asString()).isEqualTo("WL-1");
            assertThat(sighting.get("status").asString()).isEqualTo("pending");
            assertThat(sighting.get("samples").asInt()).isGreaterThanOrEqualTo(3);
            assertThat(sighting.at("/position/lat").asDouble()).isBetween(17.44, 17.46);
            JsonNode live = faceWith(console, "review", "pending");
            assertThat(live.get("severity").asString()).isEqualTo("critical");
            assertThat(live.at("/face/sightingId").asString()).isEqualTo(id);

            // OpenRouter: quality check only, zero retention, after the alert.
            JsonNode assessed = until("the assessment", () -> {
                JsonNode a = console.last("sighting").at("/sighting/assessment");
                return a.isObject() ? a : null;
            });
            assertThat(assessed.get("scene").asString()).isEqualTo("Red jacket near a fence");
            assertThat(REQUESTS).singleElement().asString().startsWith("Bearer test-key").contains("\"zdr\":true").doesNotContain("WL-1");

            checkPicturesAndReview(id, console);
            // Still in view, already judged: no second alert.
            assertThat(sightings().size()).isEqualTo(1);
        }
    }

    private static void checkPicturesAndReview(String id, Socket console) {
        String hosur = cluster.login(gateway, "demo", "hosur");
        String acme = cluster.login(gateway, "acme", "operator");
        for (String kind : List.of("image/original", "image/enhanced", "reference")) {
            String path = "/api/sightings/" + id + "/" + kind;
            var image = cluster.get(gateway, path, operator);
            assertThat(image.status()).isEqualTo(200);
            assertThat(image.raw().headers().firstValue("Content-Type")).contains("image/jpeg");
            assertThat(image.raw().body()[0]).isEqualTo((byte) 0xff);
            for (String token : List.of(hosur, acme)) assertThat(cluster.get(gateway, path, token).status()).isEqualTo(404);
        }
        assertThat(cluster.get(gateway, "/api/audit", admin).json().get("entries").toString()).contains("\"picture\":\"reference\"");
        String review = "/api/sightings/" + id + "/review";
        String viewer = cluster.login(gateway, "demo", "viewer");
        assertThat(cluster.post(gateway, review, viewer, Map.of("status", "confirmed")).status()).isEqualTo(403);
        assertThat(cluster.get(gateway, "/api/sightings/" + id + "/reference", viewer).status()).isEqualTo(403);
        assertThat(cluster.call(gateway, "HEAD", "/api/sightings/" + id + "/reference", viewer, null).status()).isEqualTo(403);
        assertThat(cluster.post(gateway, review, acme, Map.of("status", "confirmed")).status()).isEqualTo(404);
        for (String bad : List.of("maybe", "pending")) assertThat(cluster.post(gateway, review, operator, Map.of("status", bad)).status()).isEqualTo(400);
        assertThat(cluster.post(gateway, review, operator, Map.of("status", "rejected")).json().at("/sighting/reviewedBy").asString()).isEqualTo("operator");
        assertThat(cluster.post(gateway, review, admin, Map.of("status", "confirmed")).error()).isEqualTo("Already rejected by someone else");
        assertThat(faceWith(console, "review", "rejected").get("severity").asString()).isEqualTo("info");
    }

    @Test
    @Order(3)
    void anotherWorkerTakesOverWhenOneStops() {
        Cluster.Node second = cluster.faces("--dronez.open-router.api-key=", openRouterUrl);
        AtomicReference<byte[]> camera = new AtomicReference<>(BLUE);
        try (Socket console = Socket.console(gateway, operator); Socket ignored = Socket.drone(ingest).fly(camera::get)) {
            assertThat(gateway.get(FaceBoard.class).drones()).hasSize(1);
            faceWith(console, "status", "no_match");
            // Whichever worker has the drone, stopping the first leaves only the second.
            cluster.stop(faces);
            int seen = console.messages.size();
            until("faces from the other worker", () -> console.messages.subList(seen, console.messages.size()).stream()
                    .skip(20).anyMatch(m -> m.at("/detections/0/face/status").asString("").equals("no_match")));
        }
        faces = second;
    }

    private static HttpResponse<byte[]> find(String id, String token, byte[] picture) throws Exception {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + gateway.port() + "/api/subjects/find?id=" + id))
                .header("Content-Type", "image/jpeg").POST(HttpRequest.BodyPublishers.ofByteArray(picture));
        if (token != null) request.header("Authorization", "Bearer " + token);
        try (HttpClient http = HttpClient.newHttpClient()) {
            return http.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
        }
    }

    @Test
    @Order(4)
    void findsAPersonInARecordedVideoPicture() throws Exception {
        int before = sightings().size();
        JsonNode same = Json.MAPPER.readTree(find("WL-1", admin, RED).body()).at("/faces/0");
        assertThat(same.get("match").asBoolean()).isTrue();
        assertThat(same.get("similarity").asDouble()).isGreaterThan(0.99);
        assertThat(same.at("/bbox/x").asDouble()).isEqualTo(260 / 640.0);
        JsonNode stranger = Json.MAPPER.readTree(find("WL-1", admin, BLUE).body()).at("/faces/0");
        assertThat(stranger.get("match").asBoolean()).isFalse();
        assertThat(Json.MAPPER.readTree(find("WL-1", admin, GREEN).body()).get("faces").isEmpty()).isTrue();

        // Two people at once: each face gets the name of the one it looks like.
        assertThat(enrol(admin, BLUE, Map.of("id", "WL-2"))).isEqualTo(201);
        assertThat(same.get("subjectId").asString()).isEqualTo("WL-1");
        assertThat(Json.MAPPER.readTree(find("WL-1,WL-2", admin, BLUE).body()).at("/faces/0/subjectId").asString()).isEqualTo("WL-2");
        assertThat(cluster.get(gateway, "/api/subjects/WL-2/photo", admin).raw().headers().firstValue("Content-Type")).contains("image/jpeg");
        assertThat(cluster.get(gateway, "/api/subjects/WL-2/photo", operator).status()).isEqualTo(403);
        assertThat(cluster.get(gateway, "/api/subjects/WL-9/photo", admin).status()).isEqualTo(404);
        assertThat(cluster.call(gateway, "DELETE", "/api/subjects/WL-2", admin, null).status()).isEqualTo(200);
        assertThat(find("WL-1,WL-2", admin, RED).statusCode()).isEqualTo(404);
        assertThat(find("", admin, RED).statusCode()).isEqualTo(400);

        assertThat(find("WL-1", null, RED).statusCode()).isEqualTo(401);
        assertThat(find("WL-1", operator, RED).statusCode()).isEqualTo(403);
        assertThat(find("WL-9", admin, RED).statusCode()).isEqualTo(404);
        assertThat(find("WL-1", admin, "nope".getBytes()).statusCode()).isEqualTo(422);
        assertThat(find("WL-1", admin, new byte[9 * 1024 * 1024]).statusCode()).isEqualTo(413);

        // Recorded once per person however many pictures are looked at, and nothing else is kept.
        String audit = cluster.get(gateway, "/api/audit", admin).json().get("entries").toString();
        assertThat(audit.split("video_searched", -1)).hasSize(3);
        assertThat(sightings().size()).isEqualTo(before);
    }

    @Test
    @Order(5)
    void deletingAPersonDeletesTheirSightings() {
        assertThat(cluster.call(gateway, "DELETE", "/api/subjects/WL-1", admin, null).status()).isEqualTo(200);
        assertThat(cluster.call(gateway, "DELETE", "/api/subjects/WL-1", admin, null).status()).isEqualTo(404);
        assertThat(sightings().isEmpty()).isTrue();
    }
}
