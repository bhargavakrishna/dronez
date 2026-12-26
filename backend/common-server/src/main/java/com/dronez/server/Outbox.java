package com.dronez.server;

import com.dronez.common.Json;
import java.io.IOException;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.PingMessage;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketMessage;
import org.springframework.web.socket.WebSocketSession;

/**
 * Sends to one connection from its own thread, so a slow receiver never holds up anyone else. Messages wait in a
 * short queue; a receiver that lets it fill up is disconnected.
 */
public final class Outbox {
    private static final int MAX_WAITING = 100;

    private final WebSocketSession session;
    private final BlockingQueue<Supplier<WebSocketMessage<?>>> queue = new LinkedBlockingQueue<>(MAX_WAITING);
    private final AtomicReference<TextMessage> latest = new AtomicReference<>();
    private final Thread sender;

    public Outbox(WebSocketSession session) {
        this.session = session;
        this.sender = Thread.ofVirtual().name("outbox-" + session.getId()).start(this::run);
    }

    public void send(Object message) {
        TextMessage text = new TextMessage(Json.bytes(message));
        add(() -> text);
    }

    /** For live pictures of the world: one that was not sent yet is replaced, never queued behind. */
    public void sendLatest(TextMessage message) {
        if (latest.getAndSet(message) == null) add(() -> latest.getAndSet(null));
    }

    public void ping() {
        add(PingMessage::new);
    }

    /** Never waits, even when the other side has stopped reading. */
    public void close(CloseStatus status) {
        Thread.startVirtualThread(() -> {
            try {
                session.close(status);
            } catch (IOException e) {
                // Already gone.
            }
        });
    }

    /** Call when the connection has closed. */
    public void stop() {
        sender.interrupt();
    }

    private void add(Supplier<WebSocketMessage<?>> message) {
        if (!queue.offer(message)) close(CloseStatus.SESSION_NOT_RELIABLE);
    }

    private void run() {
        try {
            while (session.isOpen()) session.sendMessage(queue.take().get());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (IOException | IllegalStateException e) {
            close(CloseStatus.SESSION_NOT_RELIABLE);
        }
    }
}
