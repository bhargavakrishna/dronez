package com.dronez.server;

import com.dronez.common.ClientAddress;
import com.dronez.common.limit.KeyedLimiter;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.Semaphore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.server.HandshakeInterceptor;

/** Decides who may open a live connection. Limits come first, before any database work. */
public abstract class GuardedHandshake implements HandshakeInterceptor {
    private static final Logger log = LoggerFactory.getLogger(GuardedHandshake.class);
    /** A whole command centre may share one address and reconnect together, so the burst is generous. */
    private static final int BURST = 60;
    private static final int PER_SECOND = 5;
    private static final int MAX_PENDING = 50;

    private final KeyedLimiter perAddress = new KeyedLimiter(BURST, PER_SECOND);
    private final Semaphore pending = new Semaphore(MAX_PENDING);
    private final int proxyHops;

    protected GuardedHandshake(int proxyHops) {
        this.proxyHops = proxyHops;
    }

    /** Empty = welcome. Anything put in {@code attributes} is available to the handler. */
    protected abstract Optional<HttpStatus> refuse(ServerHttpRequest request, Map<String, Object> attributes);

    @Override
    public final boolean beforeHandshake(ServerHttpRequest request, ServerHttpResponse response, WebSocketHandler handler, Map<String, Object> attributes) {
        Optional<HttpStatus> refusal = decide(request, attributes);
        refusal.ifPresent(response::setStatusCode);
        return refusal.isEmpty();
    }

    private Optional<HttpStatus> decide(ServerHttpRequest request, Map<String, Object> attributes) {
        String address = ClientAddress.of(request.getRemoteAddress().getAddress().getHostAddress(),
                String.join(",", request.getHeaders().getValuesAsList("X-Forwarded-For")), proxyHops);
        if (!perAddress.tryRemove(address)) return Optional.of(HttpStatus.TOO_MANY_REQUESTS);
        if (!pending.tryAcquire()) return Optional.of(HttpStatus.SERVICE_UNAVAILABLE);
        try {
            return refuse(request, attributes);
        } catch (RuntimeException e) {
            log.error("Connection check failed", e);
            return Optional.of(HttpStatus.SERVICE_UNAVAILABLE);
        } finally {
            pending.release();
        }
    }

    @Override
    public void afterHandshake(ServerHttpRequest request, ServerHttpResponse response, WebSocketHandler handler, Exception exception) {
        // Nothing to do.
    }
}
