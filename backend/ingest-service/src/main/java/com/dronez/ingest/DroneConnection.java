package com.dronez.ingest;

import com.dronez.common.Json;
import com.dronez.common.Messages;
import com.dronez.common.event.FaceSample;
import com.dronez.common.event.FaceUpdate;
import com.dronez.common.event.SiteEvent;
import com.dronez.common.limit.TokenBucket;
import com.dronez.common.model.Detection;
import com.dronez.common.model.DeviceMessage;
import com.dronez.common.model.Downlink;
import com.dronez.common.model.DroneState;
import com.dronez.common.model.Limits;
import com.dronez.data.drone.DroneIdentity;
import com.dronez.data.drone.DroneRepository;
import com.dronez.messaging.Bus;
import com.dronez.messaging.Channels;
import com.dronez.messaging.FaceBoard;
import com.dronez.server.CloseCodes;
import com.dronez.server.Heartbeat;
import com.dronez.server.Outbox;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketSession;

/** One connected drone. Its messages arrive one at a time, in order. */
class DroneConnection {
    private static final Logger log = LoggerFactory.getLogger(DroneConnection.class);
    private static final long HEARTBEAT_MS = 4000;
    private static final long PERSIST_MS = 1000;
    /** Onboard detections older than this are dropped rather than shown as current. */
    private static final long DETECTIONS_TTL_MS = 3000;
    private static final long FACES_TTL_MS = 2500;
    private static final long CAMERA_LIVE_MS = 3000;
    /** Consecutive bad messages before the connection is dropped as broken or hostile. */
    private static final int MAX_BAD_MESSAGES = 20;
    /** Telemetry, detections and confirmations together, counted before anything is parsed. */
    private static final int MAX_TEXT_PER_S = 40;
    private static final int MAX_TEXT_BYTES = 128 * 1024;
    private static final int MAX_FRAMES_PER_S = 15;
    /** All drones share the way to the consoles. One must not be able to fill it. */
    private static final int MAX_FRAME_BYTES_PER_S = 4 * Limits.MAX_FRAME_BYTES;

    /** Something seen, and when we heard about it. */
    private record Seen(long at, List<Detection> list) {
        static final Seen NOTHING = new Seen(0, List.of());

        Stream<Detection> within(long ttlMs, long now) {
            return now - at < ttlMs ? list.stream() : Stream.empty();
        }
    }

    private final WebSocketSession session;
    private final DroneIdentity drone;
    private final DroneRepository drones;
    private final Bus bus;
    private final FaceBoard faceBoard;
    private final int faceSampleMs;
    private final Outbox outbox;
    private final String siteChannel;
    private final List<Bus.Subscription> subscriptions = new CopyOnWriteArrayList<>();
    private final TokenBucket reports = new TokenBucket(Limits.MAX_TELEMETRY_HZ * 2, Limits.MAX_TELEMETRY_HZ * 2);
    private final TokenBucket texts = new TokenBucket(MAX_TEXT_PER_S, MAX_TEXT_PER_S);
    private final TokenBucket frames = new TokenBucket(MAX_FRAMES_PER_S, MAX_FRAMES_PER_S);
    private final TokenBucket frameBytes = new TokenBucket(MAX_FRAME_BYTES_PER_S, MAX_FRAME_BYTES_PER_S);
    private final Assembler text = new Assembler(MAX_TEXT_BYTES);
    private final Assembler binary = new Assembler(Limits.MAX_FRAME_BYTES);
    private final AtomicBoolean saving = new AtomicBoolean();

    private volatile Future<?> heartbeat;
    private volatile boolean closed;
    private volatile boolean alive = true;
    private volatile Seen faces = Seen.NOTHING;
    private Seen onboard = Seen.NOTHING;
    private DeviceMessage.Telemetry telemetry;
    private long frameAt;
    private long sampledAt;
    private long savedAt;
    private int bad;

    DroneConnection(WebSocketSession session, DroneIdentity drone, DroneRepository drones, Bus bus, FaceBoard faceBoard, int faceSampleMs) {
        this.session = session;
        this.drone = drone;
        this.drones = drones;
        this.bus = bus;
        this.faceBoard = faceBoard;
        this.faceSampleMs = faceSampleMs;
        this.outbox = new Outbox(session);
        this.siteChannel = Channels.site(drone.ref().tenantId(), drone.ref().siteId());
    }

    void start(Heartbeat clock) {
        var ref = drone.ref();
        String downlink = Channels.downlink(ref.tenantId(), ref.droneId());
        subscriptions.add(bus.subscribe(downlink, this::onDownlink));
        if (drone.faceRecognition()) {
            subscriptions.add(bus.subscribe(Channels.faces(ref), this::onFaces));
            faceBoard.list(ref);
        }
        heartbeat = clock.every(HEARTBEAT_MS, this::beat);
        bus.publishJson(downlink, new Downlink.Takeover(ref.epoch()));
        outbox.send(new Downlink.Hello(ref.droneId(), ref.siteId(), ref.epoch(), System.currentTimeMillis()));
        log.info("Drone connected: {}", ref.key());
    }

    void stop(CloseStatus status) {
        closed = true;
        if (heartbeat != null) heartbeat.cancel(false);
        subscriptions.forEach(Bus.Subscription::close);
        if (drone.faceRecognition()) faceBoard.unlist(drone.ref());
        outbox.stop();
        log.info("Drone disconnected: {} code={}", drone.ref().key(), status.getCode());
    }

    void onPong() {
        alive = true;
    }

    void onText(String piece, boolean last) {
        if (!text.add(piece.getBytes(StandardCharsets.UTF_8))) {
            outbox.close(CloseStatus.TOO_BIG_TO_PROCESS);
            return;
        }
        if (!last) return;
        String message = new String(text.take(), StandardCharsets.UTF_8);
        if (texts.tryRemove()) onMessage(message, System.currentTimeMillis());
    }

    void onBinary(byte[] piece, boolean last) {
        if (!binary.add(piece)) {
            outbox.close(CloseStatus.TOO_BIG_TO_PROCESS);
            return;
        }
        if (last) onFrame(binary.take(), System.currentTimeMillis());
    }

    private void onMessage(String json, long now) {
        Optional<DeviceMessage> message = Messages.parse(json, DeviceMessage.class);
        if (message.isEmpty()) {
            bad++;
            if (bad == 1) log.warn("Invalid message from drone {}", drone.ref().key());
            if (bad >= MAX_BAD_MESSAGES) outbox.close(CloseStatus.POLICY_VIOLATION);
            return;
        }
        bad = 0;
        switch (message.get()) {
            case DeviceMessage.Ack ack -> bus.publishJson(siteChannel, new SiteEvent.CommandAcked(ack.id(),
                    ack.error() == null ? null : drone.ref().droneId() + ": " + ack.error()));
            case DeviceMessage.Detections d -> {
                if (reports.tryRemove()) onboard = new Seen(now, Normaliser.detections(drone.ref().droneId(), d, now / 1000.0));
            }
            case DeviceMessage.Telemetry t -> {
                if (!reports.tryRemove()) return;
                telemetry = t;
                report(now);
            }
        }
    }

    private void onFrame(byte[] jpeg, long now) {
        if (jpeg.length < 2 || (jpeg[0] & 0xff) != 0xff || (jpeg[1] & 0xff) != 0xd8 || !frames.tryRemove() || !frameBytes.tryRemove(jpeg.length)) return;
        frameAt = now;
        var ref = drone.ref();
        bus.publish(Channels.frames(ref.tenantId(), ref.droneId()), jpeg);
        if (!drone.faceRecognition() || telemetry == null || now - sampledAt < faceSampleMs) return;
        sampledAt = now;
        bus.publish(Channels.samples(ref), new FaceSample(now, telemetry, jpeg).encode());
    }

    private void report(long now) {
        List<Detection> seen = Stream.concat(faces.within(FACES_TTL_MS, now), onboard.within(DETECTIONS_TTL_MS, now)).toList();
        DroneState state = new DroneState(drone.ref().droneId(), drone.ref().epoch(), now,
                Normaliser.telemetry(drone.ref().droneId(), telemetry, now - frameAt < CAMERA_LIVE_MS), seen);
        bus.publishJson(siteChannel, new SiteEvent.StateChanged(state));
        if (now - savedAt < PERSIST_MS || !saving.compareAndSet(false, true)) return;
        savedAt = now;
        Thread.startVirtualThread(() -> save(state));
    }

    private void save(DroneState state) {
        try {
            if (!drones.save(drone, state)) dismiss();
        } catch (RuntimeException e) {
            log.warn("Drone {} not stored: {}", drone.ref().key(), e.getMessage());
        } finally {
            saving.set(false);
        }
    }

    private void beat() {
        if (closed) return;
        if (!alive) {
            outbox.close(CloseCodes.NO_ANSWER);
            return;
        }
        alive = false;
        outbox.ping();
        if (drone.faceRecognition()) faceBoard.list(drone.ref());
        try {
            if (!drones.isStillValid(drone)) dismiss();
        } catch (RuntimeException e) {
            log.warn("Drone {} could not be checked: {}", drone.ref().key(), e.getMessage());
        }
    }

    private void onDownlink(byte[] payload) {
        switch (Json.read(payload, Downlink.class)) {
            case Downlink.Takeover t -> {
                if (t.epoch() > drone.ref().epoch()) dismiss();
            }
            case Downlink.CommandMessage c -> outbox.send(c);
            case Downlink.Hello h -> { }
        }
    }

    private void onFaces(byte[] payload) {
        FaceUpdate update = Json.read(payload, FaceUpdate.class);
        if (update.epoch() == drone.ref().epoch()) faces = new Seen(System.currentTimeMillis(), update.detections());
    }

    /** Key revoked, replaced by a newer connection, or settings changed. */
    private void dismiss() {
        if (session.isOpen()) outbox.close(CloseCodes.UNAUTHORIZED);
    }
}
