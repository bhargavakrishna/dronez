package com.dronez.gateway.live;

import com.dronez.common.Messages;
import com.dronez.common.limit.TokenBucket;
import com.dronez.common.model.Command;
import com.dronez.common.model.ServerMessage;
import com.dronez.data.TenantDb;
import com.dronez.data.auth.Caller;
import com.dronez.data.auth.SessionRepository;
import com.dronez.data.site.SiteInfo;
import com.dronez.data.site.SiteRepository;
import com.dronez.server.CloseCodes;
import com.dronez.server.Heartbeat;
import com.dronez.server.Outbox;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Tags;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Future;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.PongMessage;
import org.springframework.web.socket.SubProtocolCapable;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.AbstractWebSocketHandler;

/** Every console connected to this node. */
@Component
public class ConsoleConnections extends AbstractWebSocketHandler implements SubProtocolCapable {
    private static final Logger log = LoggerFactory.getLogger(ConsoleConnections.class);
    /** Also how long a signed-out or un-granted operator can keep a view already open. */
    private static final long RECHECK_MS = 5000;
    private static final int MAX_COMMAND_BYTES = 4096;
    private static final int MAX_CONSOLES = 1000;
    private static final int MAX_PER_TENANT = 300;
    static final int MAX_PER_USER = 10;

    private final Map<String, Console> open = new ConcurrentHashMap<>();
    private final SiteHubs hubs;
    private final CommandService commands;
    private final SessionRepository sessions;
    private final TenantDb db;
    private final SiteRepository sites;
    private final Heartbeat heartbeat;

    ConsoleConnections(SiteHubs hubs, CommandService commands, SessionRepository sessions, TenantDb db, SiteRepository sites,
                       Heartbeat heartbeat, MeterRegistry metrics) {
        this.hubs = hubs;
        this.commands = commands;
        this.sessions = sessions;
        this.db = db;
        this.sites = sites;
        this.heartbeat = heartbeat;
        metrics.gaugeMapSize("dronez.consoles.connected", Tags.empty(), open);
    }

    boolean isFull() {
        return open.size() >= MAX_CONSOLES;
    }

    boolean isFullFor(Caller caller) {
        List<Caller> colleagues = open.values().stream().map(c -> c.caller).filter(c -> c.tenantId().equals(caller.tenantId())).toList();
        long own = colleagues.stream().filter(c -> c.username().equals(caller.username())).count();
        return own >= MAX_PER_USER || colleagues.size() >= MAX_PER_TENANT;
    }

    @Override
    public List<String> getSubProtocols() {
        return List.of(ConsoleHandshake.PROTOCOL);
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        session.setTextMessageSizeLimit(MAX_COMMAND_BYTES);
        Console console = new Console(session, (Caller) session.getAttributes().get(ConsoleHandshake.CALLER),
                (SiteInfo) session.getAttributes().get(ConsoleHandshake.SITE));
        open.put(session.getId(), console);
        console.start();
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        open.get(session.getId()).onCommand(message.getPayload());
    }

    @Override
    protected void handlePongMessage(WebSocketSession session, PongMessage message) {
        open.get(session.getId()).alive = true;
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        Console console = open.remove(session.getId());
        if (console != null) console.stop();
    }

    private final class Console {
        private final Outbox outbox;
        private final SiteInfo site;
        private final TokenBucket budget = new TokenBucket(10, 5);
        private volatile Caller caller;
        private volatile boolean alive = true;
        private SiteHubs.Lease lease;
        private Future<?> recheck;

        Console(WebSocketSession session, Caller caller, SiteInfo site) {
            this.outbox = new Outbox(session);
            this.caller = caller;
            this.site = site;
        }

        void start() {
            lease = hubs.acquire(caller.tenantId(), site);
            outbox.send(new ServerMessage.Welcome(SitePicture.site(site, lease.hub().states(), System.currentTimeMillis()), caller.operator()));
            lease.hub().add(outbox);
            recheck = heartbeat.every(RECHECK_MS, this::check);
        }

        void stop() {
            if (recheck != null) recheck.cancel(false);
            if (lease != null) {
                lease.hub().remove(outbox);
                lease.release().run();
            }
            outbox.stop();
        }

        void onCommand(String json) {
            if (!budget.tryRemove()) {
                fail("Rate limit exceeded");
                return;
            }
            Optional<Command> command = Messages.parse(json, Command.class);
            if (command.isEmpty()) {
                fail("Invalid command");
                return;
            }
            // Waits up to 5 s for the drone's answer, so it must not hold up the connection.
            Thread.startVirtualThread(() -> {
                try {
                    commands.execute(caller, lease.hub(), command.get()).ifPresent(this::fail);
                } catch (RuntimeException e) {
                    log.error("Command failed", e);
                    fail("The command could not be sent");
                }
            });
        }

        private void fail(String message) {
            outbox.send(new ServerMessage.Failure(message));
        }

        private void check() {
            if (!alive) {
                outbox.close(CloseCodes.NO_ANSWER);
                return;
            }
            alive = false;
            outbox.ping();
            try {
                Optional<Caller> now = sessions.resolve(caller.tokenHash());
                if (now.isEmpty()) {
                    outbox.close(CloseCodes.UNAUTHORIZED);
                } else if (db.tenant(caller.tenantId(), q -> sites.find(q, now.get(), site.id())).isEmpty()) {
                    outbox.close(CloseCodes.UNKNOWN_SITE);
                } else {
                    caller = now.get();
                }
            } catch (RuntimeException e) {
                // Cannot check = cannot keep serving. The console reconnects once the database is back.
                log.warn("Console could not be checked: {}", e.getMessage());
                outbox.close(CloseStatus.SERVICE_RESTARTED);
            }
        }
    }
}
