package com.dronez.ingest;

import com.dronez.data.drone.DroneIdentity;
import com.dronez.data.drone.DroneRepository;
import com.dronez.messaging.Bus;
import com.dronez.messaging.FaceBoard;
import com.dronez.server.Heartbeat;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Tags;
import java.nio.ByteBuffer;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.PongMessage;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.AbstractWebSocketHandler;

/** Drone uplink: /ingest. The drone always dials out, so it works behind mobile-network NAT. */
@Component
class DroneConnections extends AbstractWebSocketHandler {
    private final Map<String, DroneConnection> open = new ConcurrentHashMap<>();
    private final IngestProperties properties;
    private final DroneRepository drones;
    private final Bus bus;
    private final FaceBoard faceBoard;
    private final Heartbeat heartbeat;

    DroneConnections(IngestProperties properties, DroneRepository drones, Bus bus, FaceBoard faceBoard, Heartbeat heartbeat, MeterRegistry metrics) {
        this.properties = properties;
        this.drones = drones;
        this.bus = bus;
        this.faceBoard = faceBoard;
        this.heartbeat = heartbeat;
        metrics.gaugeMapSize("dronez.drones.connected", Tags.empty(), open);
    }

    boolean isFull() {
        return open.size() >= properties.maxDrones();
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        DroneIdentity drone = (DroneIdentity) session.getAttributes().get(DroneHandshake.IDENTITY);
        DroneConnection connection = new DroneConnection(session, drone, drones, bus, faceBoard, properties.faceSampleMs());
        open.put(session.getId(), connection);
        connection.start(heartbeat);
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        open.get(session.getId()).onText(message.getPayload(), message.isLast());
    }

    @Override
    protected void handleBinaryMessage(WebSocketSession session, BinaryMessage message) {
        ByteBuffer payload = message.getPayload();
        byte[] bytes = new byte[payload.remaining()];
        payload.get(bytes);
        open.get(session.getId()).onBinary(bytes, message.isLast());
    }

    @Override
    protected void handlePongMessage(WebSocketSession session, PongMessage message) {
        open.get(session.getId()).onPong();
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        DroneConnection connection = open.remove(session.getId());
        if (connection != null) connection.stop(status);
    }

    /** Pictures arrive in pieces, so each connection only holds memory for what it is receiving. */
    @Override
    public boolean supportsPartialMessages() {
        return true;
    }
}
