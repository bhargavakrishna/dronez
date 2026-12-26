package com.dronez.it;

import static com.dronez.it.Cluster.SITE;
import static com.dronez.it.Cluster.until;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.dronez.it.Cluster.Reply;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.ToIntFunction;
import java.util.stream.IntStream;
import java.util.stream.StreamSupport;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

class ApiIT {
    private static Cluster cluster;
    private static Cluster.Node gateway;
    private static Cluster.Node ingest;
    private static String admin;
    private static String operator;
    private static String hosur;
    private static String acme;

    @BeforeAll
    static void start() {
        cluster = new Cluster();
        gateway = cluster.gateway("--spring.profiles.active=dev");
        ingest = cluster.ingest();
        admin = cluster.login(gateway, "demo", "admin");
        operator = cluster.login(gateway, "demo", "operator");
        hosur = cluster.login(gateway, "demo", "hosur");
        acme = cluster.login(gateway, "acme", "operator");
    }

    @AfterAll
    static void stop() {
        cluster.close();
    }

    private static int status(String path, String token) {
        return cluster.get(gateway, path, token).status();
    }

    private static Reply signIn(String tenant, String username, String password, String... headers) {
        Map<String, String> body = tenant == null ? Map.of("username", username, "password", password)
                : Map.of("tenant", tenant, "username", username, "password", password);
        return cluster.call(gateway, "POST", "/api/login", null, body, headers);
    }

    private static List<String> sites(String token) {
        return StreamSupport.stream(cluster.get(gateway, "/api/sites", token).json().get("sites").spliterator(), false).map(s -> s.get("id").asString()).toList();
    }

    @Test
    void signInSaysTheSameForEveryWrongPart() {
        assertThat(signIn(null, "operator", Cluster.PASSWORD).error()).isEqualTo("Organisation is required");
        for (Reply r : List.of(signIn("demo", "operator", "nope"), signIn("demo", "nobody", Cluster.PASSWORD), signIn("acme", "admin", Cluster.PASSWORD))) {
            assertThat(r.status()).isEqualTo(401);
            assertThat(r.error()).isEqualTo("Invalid organisation, username or password");
        }
    }

    @Test
    void stopsGuessingAtOneAccountOnEveryNodeWithoutBlockingOthers() {
        Cluster.Node second = cluster.gateway("--spring.profiles.active=dev");
        Map<String, String> guess = Map.of("tenant", "acme", "username", "target", "password", "x");
        List<Integer> statuses = new ArrayList<>();
        for (int i = 0; i < 11; i++) statuses.add(cluster.post(i % 2 == 0 ? gateway : second, "/api/login", null, guess).status());
        assertThat(statuses.subList(0, 10)).containsOnly(401);
        assertThat(statuses.getLast()).isEqualTo(429);
        assertThat(cluster.login(second, "demo", "operator")).isNotEmpty();
        cluster.stop(second);
    }

    @Test
    void endsASessionOnSignOutAndForADisabledUser() {
        String first = cluster.login(gateway, "demo", "viewer");
        assertThat(cluster.get(gateway, "/api/session", first).json().at("/operator/role").asString()).isEqualTo("viewer");
        cluster.post(gateway, "/api/logout", first, null);
        assertThat(status("/api/session", first)).isEqualTo(401);
        String second = cluster.login(gateway, "demo", "viewer");
        Cluster.sql(gateway, "UPDATE users SET disabled = true WHERE username = 'viewer'");
        assertThat(status("/api/session", second)).isEqualTo(401);
        Cluster.sql(gateway, "UPDATE users SET disabled = false WHERE username = 'viewer'");
    }

    @Test
    void rejectsForeignOriginsUnknownPathsAndJunk() {
        Reply foreign = cluster.call(gateway, "GET", "/api/sites", operator, null, "Origin", "https://evil.example");
        assertThat(foreign.status()).isEqualTo(403);
        Reply own = cluster.call(gateway, "GET", "/api/sites", operator, null, "Origin", Cluster.ORIGIN);
        assertThat(own.raw().headers().firstValue("Access-Control-Allow-Origin")).contains(Cluster.ORIGIN);
        assertThat(own.raw().headers().firstValue("Cache-Control").orElse("")).contains("no-store");
        assertThat(status("/api/nope", operator)).isEqualTo(404);
        assertThat(status("/api/nope", null)).isEqualTo(401);
        assertThat(signIn("demo", "x".repeat(20_000), "x").status()).isEqualTo(413);
        assertThat(signIn("Bad Tenant!", "x", "x").error()).isEqualTo("Invalid request: check \"tenant\"");
        assertThat(cluster.post(gateway, "/api/login", null, List.of(1)).status()).isEqualTo(400);
        assertThat(cluster.call(gateway, "DELETE", "/api/login", operator, null).status()).isEqualTo(405);
        assertThat(cluster.get(gateway, "/healthz", null).json().get("ok").asBoolean()).isTrue();
        assertThat(status("/actuator/health", null)).isEqualTo(404);
    }

    @Test
    void countsCallersByTheAddressOurProxyAdded() {
        ToIntFunction<String> left = ip -> Integer.parseInt(cluster.call(gateway, "GET", "/healthz", null, null, "X-Forwarded-For", ip)
                .raw().headers().firstValue("X-RateLimit-Remaining").orElseThrow());
        int first = left.applyAsInt("1.1.1.1, 9.9.9.9");
        assertThat(left.applyAsInt("2.2.2.2, 9.9.9.9")).isLessThanOrEqualTo(first);
        assertThat(left.applyAsInt("9.9.9.8")).isEqualTo(599);
        List<Integer> many = IntStream.range(0, 40).mapToObj(i -> signIn("demo", "u" + i, "x", "X-Forwarded-For", "8.8.8.8").status()).toList();
        assertThat(many).contains(429);
        // The same path in disguise counts too.
        List<Integer> encoded = IntStream.range(0, 40).mapToObj(i -> cluster.call(gateway, "POST", "/api/%6Cogin", null,
                Map.of("tenant", "demo", "username", "e" + i, "password", "x"), "X-Forwarded-For", "8.8.4.4").status()).toList();
        assertThat(encoded).contains(401, 429);
    }

    @Test
    void separatesOrganisationsAndCommandCentres() {
        assertThat(sites(admin)).containsExactly("hosur-wh7", SITE);
        assertThat(sites(operator)).containsExactly("hosur-wh7", SITE);
        assertThat(sites(hosur)).containsExactly("hosur-wh7");
        assertThat(sites(acme)).containsExactly("acme-yard");
    }

    @Test
    void keepsAdministrationForOrganisationWideAdmins() {
        Cluster.sql(gateway, "INSERT INTO users SELECT tenant_id, 'centre-admin', 'Centre Admin', 'admin', password_hash, 'hosur', false "
                + "FROM users WHERE tenant_id = 'demo' AND username = 'admin'");
        String centreAdmin = cluster.login(gateway, "demo", "centre-admin");
        for (String token : List.of(centreAdmin, operator)) {
            for (String path : List.of("/api/audit", "/api/subjects", "/api/watchlists")) assertThat(status(path, token)).isEqualTo(403);
            assertThat(cluster.call(gateway, "DELETE", "/api/subjects/WL-1", token, null).status()).isEqualTo(403);
        }
        JsonNode entries = cluster.get(gateway, "/api/audit", admin).json().get("entries");
        assertThat(entries.toString()).contains("sign_in");
    }

    @Test
    void servesLocationsHistoryAndVideoToUsersOfTheSiteOnly() throws IOException {
        byte[] jpeg = Cluster.picture(0, 255, 0);
        try (Socket ignored = Socket.drone(ingest).fly(() -> jpeg)) {
            JsonNode found = until("a location", () -> {
                JsonNode d = cluster.get(gateway, "/api/locations", operator).json().at("/drones/0");
                return d.path("online").asBoolean(false) ? d : null;
            });
            assertThat(found.get("siteId").asString()).isEqualTo(SITE);
            assertThat(found.get("headingDeg").asDouble()).isEqualTo(270);
            String track = "/api/sites/" + SITE + "/drones/UAV-01/track";
            assertThat(cluster.get(gateway, track, operator).json().at("/points/0/lat").asDouble()).isEqualTo(17.4478);
            assertThat(status(track + "?minutes=0", operator)).isEqualTo(400);
            assertThat(status(track + "?minutes=x", operator)).isEqualTo(400);
            Map<String, String> wanted = Map.of("siteId", SITE, "droneId", "UAV-01");
            for (String token : List.of(hosur, acme)) {
                assertThat(cluster.get(gateway, "/api/locations", token).json().get("drones").isEmpty()).isTrue();
                assertThat(status(track, token)).isEqualTo(404);
                assertThat(cluster.post(gateway, "/api/video/ticket", token, wanted).status()).isEqualTo(404);
            }
            assertThat(cluster.post(gateway, "/api/video/ticket", operator, Map.of("siteId", "../x", "droneId", "UAV-01")).status()).isEqualTo(400);

            String url = cluster.post(gateway, "/api/video/ticket", operator, wanted).json().get("url").asString();
            try (InputStream video = open(url)) {
                String start = new String(video.readNBytes(jpeg.length + 100), StandardCharsets.ISO_8859_1);
                assertThat(start).startsWith("--frame\r\nContent-Type: image/jpeg").contains(new String(jpeg, 0, jpeg.length - 20, StandardCharsets.ISO_8859_1));
            }
            assertThat(status(url, null)).isEqualTo(401); // tickets work once
            assertThat(status("/api/video/stream", null)).isEqualTo(401);
        }
    }

    private static InputStream open(String path) throws IOException {
        var connection = URI.create("http://127.0.0.1:" + gateway.port() + path).toURL().openConnection();
        connection.setReadTimeout(8000);
        return connection.getInputStream();
    }

    @Test
    void retiresTheOldestVideoWhenOnePersonOpensTooMany() throws IOException {
        List<InputStream> streams = new ArrayList<>();
        for (int i = 0; i < 9; i++) {
            String url = cluster.post(gateway, "/api/video/ticket", admin, Map.of("siteId", "hosur-wh7", "droneId", "UAV-02")).json().get("url").asString();
            InputStream s = open(url);
            assertThat(s.readNBytes(9)).hasSize(9);
            streams.add(s);
        }
        assertThat(streams.getFirst().read()).isEqualTo(-1);
        // The others are still open: no pictures, only the sign of life.
        assertThat(streams.getLast().read()).isEqualTo('X');
        for (InputStream s : streams) s.close();
    }

    @Test
    void demoAccountsNeverLoadWhereOthersCanConnect() {
        assertThatThrownBy(() -> cluster.gateway("--spring.profiles.active=dev", "--server.address=0.0.0.0")).rootCause().hasMessageContaining("dev profile");
        assertThatThrownBy(() -> cluster.gateway("--dronez.gateway.session-ttl=1s")).hasStackTraceContaining("sessionTtl");
        assertThatThrownBy(() -> cluster.gateway()).hasStackTraceContaining("public demo accounts");
    }
}
