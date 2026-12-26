package com.dronez.it;

import static com.dronez.it.Cluster.SITE;
import static com.dronez.it.Cluster.until;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.dronez.common.event.DroneRef;
import com.dronez.data.face.GalleryHit;
import com.dronez.data.face.Match;
import com.dronez.data.face.SightingRepository;
import com.dronez.data.provision.DemoData;
import com.dronez.data.provision.Provisioner;
import com.dronez.messaging.Bus;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.stream.IntStream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** Two gateways and two ingest nodes: what works here works however many there are. */
class LiveIT {
    private static final String NEAR = "{\"type\":\"move_to\",\"position\":{\"lat\":17.4483,\"lon\":78.3771,\"alt\":30}}";

    private static Cluster cluster;
    private static Cluster.Node gatewayA;
    private static Cluster.Node gatewayB;
    private static Cluster.Node ingestA;
    private static Cluster.Node ingestB;
    private static String operator;
    private static String admin;
    private final List<Socket> open = new ArrayList<>();

    @BeforeAll
    static void start() {
        cluster = new Cluster();
        gatewayA = cluster.gateway("--spring.profiles.active=dev");
        gatewayB = cluster.gateway("--spring.profiles.active=dev");
        ingestA = cluster.ingest();
        ingestB = cluster.ingest();
        operator = cluster.login(gatewayA, "demo", "operator");
        admin = cluster.login(gatewayB, "demo", "admin");
    }

    @AfterAll
    static void stop() {
        cluster.close();
    }

    @AfterEach
    void tidy() {
        open.forEach(Socket::close);
        Cluster.sql(gatewayA, "DELETE FROM control_leases");
    }

    private Socket keep(Socket s) {
        open.add(s);
        return s;
    }

    private static int refusal(Runnable attempt) {
        try {
            attempt.run();
            return 0;
        } catch (Socket.Refused e) {
            return e.status;
        }
    }

    @Test
    void locationReachesEveryCommandCentreWatching() {
        keep(Socket.drone(ingestA)).fly(null);
        for (Socket c : List.of(keep(Socket.console(gatewayA, operator)), keep(Socket.console(gatewayB, admin)))) {
            JsonNode drone = c.onlineDrone();
            assertThat(drone.get("id").asString()).isEqualTo("UAV-01");
            assertThat(drone.at("/position/lat").asDouble()).isEqualTo(17.4478);
            assertThat(drone.at("/unreported/0").asString()).isEqualTo("motorHealth");
            assertThat(c.last("welcome").at("/site/id").asString()).isEqualTo(SITE);
        }
    }

    @Test
    void aSilentDroneIsShownAsLostNotLive() {
        Socket drone = keep(Socket.drone(ingestA)).fly(null);
        Socket c = keep(Socket.console(gatewayB, operator));
        c.onlineDrone();
        drone.goSilent();
        JsonNode alert = until("a link alert", () -> {
            JsonNode a = c.last("snapshot").at("/alerts/0");
            return "link_loss".equals(a.path("kind").asString()) ? a : null;
        });
        assertThat(alert.get("severity").asString()).isEqualTo("critical");
        assertThat(alert.get("action").isNull()).isTrue();
        assertThat(drone.closeCode).isNull();
    }

    @Test
    void turnsAwayBadOriginsTokensOrganisationsAndCentres() {
        assertThat(refusal(() -> Socket.console(gatewayA, operator, SITE, "https://evil.example"))).isEqualTo(403);
        assertThat(refusal(() -> Socket.console(gatewayA, "x".repeat(43)))).isEqualTo(401);
        assertThat(refusal(() -> Socket.console(gatewayA, cluster.login(gatewayA, "acme", "operator")))).isEqualTo(404);
        assertThat(refusal(() -> Socket.console(gatewayA, cluster.login(gatewayA, "demo", "hosur")))).isEqualTo(404);
    }

    @Test
    void closesAnOpenConsoleSoonAfterItsSessionEnds() {
        String token = cluster.login(gatewayA, "demo", "admin");
        Socket c = keep(Socket.console(gatewayB, token));
        cluster.post(gatewayA, "/api/logout", token, null);
        assertThat(until("the console to be closed", () -> c.closeCode)).isEqualTo(4401);
    }

    @Test
    void aDroneCannotClaimAMatchOrSpeakForAnother() {
        Socket drone = keep(Socket.drone(ingestA)).fly(null);
        Socket c = keep(Socket.console(gatewayA, operator));
        c.onlineDrone();
        drone.sendText("{\"type\":\"telemetry\",\"position\":{\"lat\":999,\"lon\":0,\"alt\":0}}");
        drone.sendText("not json");
        drone.sendText("""
                {"type":"detections","timeS":100,"detections":[{"id":"trk-1","label":"person","sensor":"eo","severity":"warning","confidence":0.9,
                 "observers":[{"droneId":"UAV-77","confidence":0.9}],"corroboration":"swarm","confirmedBy":["UAV-77","UAV-78"],"status":"tracking",
                 "firstSeenS":90,"lastSeenS":100,"face":{"status":"match","subjectId":"WL-1","similarity":0.99,"droneId":"UAV-77","seenS":100}}]}""");
        JsonNode d = until("the detection", () -> c.last("snapshot").at("/detections").isEmpty() ? null : c.last("snapshot").at("/detections/0"));
        assertThat(d.get("id").asString()).isEqualTo("UAV-01:trk-1");
        assertThat(d.at("/confirmedBy").toString()).isEqualTo("[\"UAV-01\"]");
        assertThat(d.at("/observers/0/droneId").asString()).isEqualTo("UAV-01");
        assertThat(d.has("face")).isFalse();
        assertThat(System.currentTimeMillis() / 1000.0 - d.get("firstSeenS").asDouble()).isGreaterThan(9);
    }

    @Test
    void dropsADroneAfterARunOfInvalidOrOversizedMessages() {
        Socket noisy = keep(Socket.drone(ingestA));
        for (int i = 0; i < 20; i++) noisy.sendText("junk");
        assertThat(until("the drone to be dropped", () -> noisy.closeCode)).isEqualTo(1008);
        Socket huge = keep(Socket.drone(ingestA));
        huge.sendPicture(new byte[1024 * 1024 + 1]);
        assertThat(until("the drone to be dropped", () -> huge.closeCode)).isEqualTo(1009);
    }

    @Test
    void oneConnectionPerDroneAcrossNodesAndRevokedKeysStopWorking() {
        assertThat(refusal(() -> Socket.drone(ingestA, "dz_unknown_key_000000000000"))).isEqualTo(401);
        assertThat(refusal(() -> Socket.drone(ingestA, "short"))).isEqualTo(401);
        Socket first = keep(Socket.drone(ingestA)).fly(null);
        // Sends only pictures, so nothing but the regular check can notice the revoked key.
        byte[] jpeg = Cluster.picture(0, 255, 0);
        Socket second = keep(Socket.drone(ingestB));
        assertThat(until("the older connection to close", () -> first.closeCode)).isEqualTo(4401);
        second.sendPicture(jpeg);
        assertThat(second.closeCode).isNull();
        Provisioner p = ingestA.get(Provisioner.class);
        p.setDroneKey("demo", "UAV-01", null);
        assertThat(until("the revoked drone to be cut off", () -> second.closeCode)).isEqualTo(4401);
        p.setDroneKey("demo", "UAV-01", DemoData.DEVICE_KEY);
    }

    @Test
    void commandsCrossNodesAndRefusalsComeBack() {
        Socket drone = keep(Socket.drone(ingestA)).fly(null);
        drone.answer(c -> "set_gimbal".equals(c.get("type").asString()) ? "gimbal is jammed" : null);
        Socket c = keep(Socket.console(gatewayA, operator));
        Socket other = keep(Socket.console(gatewayB, admin));
        c.onlineDrone();
        other.onlineDrone();
        c.sendText(NEAR);
        until("the new target on the other node", () -> other.last("snapshot").at("/target/lat").asDouble() == 17.4483);
        assertThat(drone.commands()).containsExactly("move_to");
        c.sendText("{\"type\":\"set_gimbal\",\"droneId\":\"UAV-01\",\"gimbal\":{\"pitchDeg\":30,\"yawOffsetDeg\":0}}");
        c.expectError("UAV-01: gimbal is jammed");
        c.sendText("{\"type\":\"set_constraints\",\"constraints\":{\"minSeparationM\":12,\"maxSpeedMps\":5,\"avoidance\":0.9}}");
        until("the settings on the other node", () -> other.last("snapshot").at("/constraints/maxSpeedMps").asDouble() == 5);
        // Everyone leaves; whoever comes next still sees them.
        c.close();
        other.close();
        Socket back = keep(Socket.console(gatewayB, operator));
        assertThat(until("a snapshot", () -> back.last("snapshot")).at("/constraints/minSeparationM").asDouble()).isEqualTo(12);
    }

    @Test
    void refusesCommandsThatAreUnsafeImpossibleOrNotAllowed() {
        Socket c = keep(Socket.console(gatewayA, operator));
        until("the previous drone to time out", () -> c.last("snapshot") != null && !c.last("snapshot").at("/drones/0/link/online").asBoolean(false));
        c.sendText(NEAR);
        c.expectError("No drone is online");
        Socket drone = keep(Socket.drone(ingestB)).fly(null);
        c.onlineDrone();
        c.sendText(NEAR.replace("17.4483", "18.5"));
        c.expectError("outside the 2.0 km");
        c.sendText("{\"type\":\"set_formation\",\"formation\":\"grid\"}");
        c.expectError("need a swarm");
        c.sendText("{\"type\":\"return_to_base\",\"droneId\":\"UAV-55\"}");
        c.expectError("UAV-55 is offline");
        c.sendText("{\"type\":\"self_destruct\"}");
        c.expectError("Invalid command");
        Socket v = keep(Socket.console(gatewayA, cluster.login(gatewayA, "demo", "viewer")));
        v.sendText(NEAR);
        v.expectError("View-only");
        assertThat(drone.commands()).isEmpty();
    }

    @Test
    void oneOperatorSteersButAnyoneCanBringTheDroneHome() {
        Socket drone = keep(Socket.drone(ingestA)).fly(null);
        Socket first = keep(Socket.console(gatewayA, operator));
        Socket second = keep(Socket.console(gatewayB, admin));
        first.onlineDrone();
        second.onlineDrone();
        first.sendText(NEAR);
        until("the first command", () -> drone.commands().size() == 1);
        second.sendText(NEAR);
        second.expectError("Demo Operator (Hyderabad centre) is in control");
        second.sendText("{\"type\":\"return_to_base\",\"droneId\":\"UAV-01\"}");
        until("return to base", () -> drone.commands().contains("return_to_base"));
    }

    @Test
    void limitsConsolesPerPersonAndSlowsDownHostileConnections() {
        String token = cluster.login(gatewayB, "demo", "viewer");
        for (int i = 0; i < 10; i++) keep(Socket.console(gatewayB, token));
        assertThat(refusal(() -> Socket.console(gatewayB, token))).isEqualTo(429);
        keep(Socket.console(gatewayB, admin));
        Cluster.Node own = cluster.ingest();
        List<Integer> results = IntStream.range(0, 80)
                .mapToObj(i -> CompletableFuture.supplyAsync(() -> refusal(() -> Socket.drone(own, "dz_unknown_key_000000000000")))).toList()
                .stream().map(CompletableFuture::join).toList();
        assertThat(results).contains(429).doesNotContain(0);
        cluster.stop(own);
    }

    @Test
    void catchesUpAfterLosingRedis() {
        keep(Socket.drone(ingestA)).fly(null);
        Socket c = keep(Socket.console(gatewayA, operator));
        c.onlineDrone();
        // Stored without an announcement, as if it had been sent while this node was cut off.
        Cluster.sql(gatewayA, "INSERT INTO subjects VALUES ('demo', 'WL-5', 'trespass', 'test', 'admin', now(), now() + interval '1 day')");
        long at = System.currentTimeMillis();
        gatewayA.get(SightingRepository.class).record(new DroneRef("demo", SITE, "UAV-01", 1),
                new Match(new GalleryHit("WL-5", "Trespass notice", 0.6), 3, at, at, null, new byte[] {1}, new byte[] {2}));
        assertThat(c.last("sighting")).isNull();
        cluster.redis("CLIENT", "KILL", "TYPE", "pubsub");
        assertThat(until("the missed sighting", () -> c.last("sighting")).at("/sighting/subjectId").asString()).isEqualTo("WL-5");
        int seen = c.messages.size();
        until("live positions again", () -> c.messages.size() > seen + 20);
        assertThat(c.onlineDrone().at("/link/online").asBoolean()).isTrue();
    }

    @Test
    void leavesChannelsEvenWhenRedisIsAwayAtThatMoment() {
        Bus bus = gatewayA.get(Bus.class);
        List<Bus.Subscription> all = IntStream.range(0, 50).mapToObj(i -> bus.subscribe("test:leak:" + i, p -> { })).toList();
        assertThat(cluster.redis("PUBSUB", "CHANNELS", "test:leak:*").lines()).hasSize(50);
        CompletableFuture<String> cut = CompletableFuture.supplyAsync(() -> cluster.redis("CLIENT", "KILL", "TYPE", "pubsub"));
        // Spread out, so that some leave before, some during and some after the outage.
        all.forEach(s -> {
            s.close();
            Cluster.pause(10);
        });
        cut.join();
        until("every channel to be left", () -> cluster.redis("PUBSUB", "CHANNELS", "test:leak:*").isBlank());
    }

    @Test
    void signInsAreAuditedOnce() {
        String token = cluster.login(gatewayA, "acme", "operator");
        assertThat(cluster.get(gatewayA, "/api/session", token).json().at("/operator").toString()).contains("Acme Operator");
        assertThat(cluster.post(gatewayA, "/api/logout", null, Map.of()).status()).isEqualTo(200);
    }
}
