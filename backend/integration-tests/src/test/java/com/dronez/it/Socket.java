package com.dronez.it;

import com.dronez.common.Json;
import com.dronez.common.model.DeviceMessage;
import com.dronez.data.provision.DemoData;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.net.http.WebSocketHandshakeException;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.concurrent.CompletionException;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;
import java.util.function.Supplier;
import tools.jackson.databind.JsonNode;

/** A drone or a console, as the real ones behave. */
class Socket implements AutoCloseable {
    private static final HttpClient HTTP = HttpClient.newHttpClient();

    final List<JsonNode> messages = new CopyOnWriteArrayList<>();
    volatile Integer closeCode;
    private final ScheduledExecutorService clock = Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().daemon().factory());
    private final WebSocket socket;
    private volatile Function<JsonNode, String> answer = m -> null;

    static final class Refused extends RuntimeException {
        final int status;

        Refused(int status) {
            super("HTTP " + status);
            this.status = status;
        }
    }

    private Socket(WebSocket.Builder builder, String url) {
        try {
            socket = builder.buildAsync(URI.create(url), new Listener()).join();
        } catch (CompletionException e) {
            clock.shutdownNow();
            if (e.getCause() instanceof WebSocketHandshakeException refused) throw new Refused(refused.getResponse().statusCode());
            throw e;
        }
    }

    static Socket drone(Cluster.Node ingest) {
        return drone(ingest, DemoData.DEVICE_KEY);
    }

    static Socket drone(Cluster.Node ingest, String key) {
        Socket s = new Socket(HTTP.newWebSocketBuilder().header("Authorization", "Bearer " + key), "ws://127.0.0.1:" + ingest.port() + "/ingest");
        Cluster.until("the drone's hello", () -> s.last("hello"));
        return s;
    }

    static Socket console(Cluster.Node gateway, String token) {
        return console(gateway, token, Cluster.SITE, Cluster.ORIGIN);
    }

    static Socket console(Cluster.Node gateway, String token, String site, String origin) {
        return new Socket(HTTP.newWebSocketBuilder().header("Origin", origin).subprotocols("dronez.v1", "bearer." + token),
                "ws://127.0.0.1:" + gateway.port() + "/ws?site=" + site);
    }

    private final class Listener implements WebSocket.Listener {
        private final StringBuilder text = new StringBuilder();

        @Override
        public CompletionStage<?> onText(WebSocket ws, CharSequence data, boolean last) {
            text.append(data);
            if (last) {
                JsonNode m = Json.MAPPER.readTree(text.toString());
                text.setLength(0);
                messages.add(m);
                if ("command".equals(m.path("type").asString())) {
                    // Off this thread: replies share the socket with the reports.
                    clock.execute(() -> {
                        String error = answer.apply(m.get("command"));
                        send(new DeviceMessage.Ack(m.get("id").asString(), error));
                    });
                }
            }
            ws.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onClose(WebSocket ws, int code, String reason) {
            closeCode = code;
            return null;
        }

        @Override
        public void onError(WebSocket ws, Throwable error) {
            if (closeCode == null) closeCode = -1;
        }
    }

    void answer(Function<JsonNode, String> next) {
        answer = next;
    }

    void send(Object message) {
        sendText(Json.text(message));
    }

    synchronized void sendText(String text) {
        if (!socket.isOutputClosed()) socket.sendText(text, true).join();
    }

    synchronized void sendPicture(byte[] jpeg) {
        if (!socket.isOutputClosed()) socket.sendBinary(ByteBuffer.wrap(jpeg), true).join();
    }

    static String telemetry() {
        return """
                {"type":"telemetry","position":{"lat":17.4478,"lon":78.3766,"alt":30},"speedMps":4,"headingDeg":-90,"battery":80,
                 "gpsErrorM":1,"role":"active","gimbal":{"pitchDeg":45,"yawOffsetDeg":0},"intent":[],"hfovDeg":84}""";
    }

    /** Reports its position, and optionally sends pictures, ten times a second. */
    Socket fly(Supplier<byte[]> camera) {
        clock.scheduleAtFixedRate(() -> {
            try {
                sendText(telemetry());
                if (camera != null) sendPicture(camera.get());
            } catch (RuntimeException e) {
                // The other side has closed.
            }
        }, 0, 100, TimeUnit.MILLISECONDS);
        return this;
    }

    /** The connection stays open, like a hung autopilot. */
    void goSilent() {
        clock.shutdownNow();
    }

    JsonNode last(String type) {
        return messages.reversed().stream().filter(m -> type.equals(m.path("type").asString())).findFirst().orElse(null);
    }

    List<String> commands() {
        return messages.stream().filter(m -> "command".equals(m.path("type").asString())).map(m -> m.at("/command/type").asString()).toList();
    }

    void expectError(String text) {
        Cluster.until("an error like: " + text, () -> messages.stream()
                .anyMatch(m -> "error".equals(m.path("type").asString()) && m.get("message").asString().contains(text)));
    }

    JsonNode onlineDrone() {
        return Cluster.until("an online drone", () -> {
            JsonNode s = last("snapshot");
            return s != null && s.at("/drones/0/link/online").asBoolean(false) ? s.at("/drones/0") : null;
        });
    }

    @Override
    public void close() {
        clock.shutdownNow();
        socket.abort();
    }
}
