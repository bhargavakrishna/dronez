package com.dronez.gateway.live;

import com.dronez.common.Json;
import com.dronez.common.event.SiteEvent;
import com.dronez.common.model.DroneState;
import com.dronez.common.model.ReviewStatus;
import com.dronez.common.model.ServerMessage;
import com.dronez.common.model.Steering;
import com.dronez.data.TenantDb;
import com.dronez.data.face.SightingRepository;
import com.dronez.data.site.SiteInfo;
import com.dronez.data.site.SiteRepository;
import com.dronez.messaging.Bus;
import com.dronez.messaging.Channels;
import com.dronez.server.Heartbeat;
import com.dronez.server.Outbox;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentSkipListMap;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.web.socket.TextMessage;

/** One site's live picture on this node, shared by every console here that is watching it. */
class SiteHub {
    private static final Logger log = LoggerFactory.getLogger(SiteHub.class);
    static final String NOT_CONFIRMED = "The drone did not confirm the command. Check its link before trying again.";
    private static final long SNAPSHOT_MS = 200;
    private static final int MAX_REVIEWS = 500;
    private static final long CATCH_UP_MS = 300_000;

    private final String tenantId;
    private final TenantDb db;
    private final SiteRepository sites;
    private final SightingRepository sightings;
    private final SiteInfo site;
    private final Map<String, DroneState> states = new ConcurrentSkipListMap<>();
    private final Map<UUID, ReviewStatus> reviews = new ConcurrentHashMap<>();
    private final Map<String, CompletableFuture<Optional<String>>> waiting = new ConcurrentHashMap<>();
    private final Set<Outbox> consoles = ConcurrentHashMap.newKeySet();
    private final Bus.Subscription subscription;
    private final Future<?> ticker;
    private volatile Steering steering;

    SiteHub(TenantDb db, Bus bus, SiteRepository sites, SightingRepository sightings, Heartbeat heartbeat, String tenantId, SiteInfo site) {
        this.site = site;
        this.tenantId = tenantId;
        this.db = db;
        this.sites = sites;
        this.sightings = sightings;
        // Subscribe first, then load: nothing published in between is missed.
        this.subscription = bus.subscribe(Channels.site(tenantId, site.id()), p -> handle(Json.read(p, SiteEvent.class)), this::catchUp);
        try {
            load();
        } catch (RuntimeException e) {
            subscription.close();
            throw e;
        }
        this.ticker = heartbeat.every(SNAPSHOT_MS, this::broadcast);
    }

    /** Reads what is stored. Anything that arrives live meanwhile is newer and stays. */
    private void load() {
        Steering steeringBefore = steering;
        Map<UUID, ReviewStatus> reviewsBefore = Map.copyOf(reviews);
        db.inTenant(tenantId, q -> {
            sites.states(q, site.id()).forEach(this::accept);
            Steering stored = sites.steering(q, site.id());
            synchronized (this) {
                if (steering == steeringBefore) steering = stored;
            }
            sightings.recentReviews(q, site.id()).forEach((id, status) ->
                    reviews.compute(id, (k, current) -> current == reviewsBefore.get(id) ? status : current));
        });
    }

    /** After losing Redis for a while: settings, decisions and alerts are sent only once, so fetch them. */
    private void catchUp() {
        try {
            load();
            long since = System.currentTimeMillis() - CATCH_UP_MS;
            db.tenant(tenantId, q -> sightings.latest(q, site.id())).stream().filter(s -> s.lastSeenAt() > since)
                    .forEach(s -> consoles.forEach(c -> c.send(new ServerMessage.SightingUpdate(s))));
        } catch (RuntimeException e) {
            log.error("Could not catch up on {}", site.id(), e);
        }
    }

    SiteInfo site() {
        return site;
    }

    List<DroneState> states() {
        return new ArrayList<>(states.values());
    }

    void add(Outbox console) {
        console.sendLatest(snapshot());
        consoles.add(console);
    }

    void remove(Outbox console) {
        consoles.remove(console);
    }

    /** The drone's error, empty for success, or a message when it did not answer. Call before sending. */
    CompletableFuture<Optional<String>> awaitAck(String commandId, long timeoutMs) {
        CompletableFuture<Optional<String>> answer = new CompletableFuture<Optional<String>>()
                .completeOnTimeout(Optional.of(NOT_CONFIRMED), timeoutMs, TimeUnit.MILLISECONDS);
        waiting.put(commandId, answer);
        answer.whenComplete((a, e) -> waiting.remove(commandId));
        return answer;
    }

    void close() {
        ticker.cancel(false);
        subscription.close();
    }

    /** Written once, however many people are watching. */
    private TextMessage snapshot() {
        return new TextMessage(Json.bytes(SitePicture.snapshot(site, states(), steering, reviews, System.currentTimeMillis())));
    }

    private void broadcast() {
        if (consoles.isEmpty()) return;
        TextMessage snapshot = snapshot();
        consoles.forEach(c -> c.sendLatest(snapshot));
    }

    private void accept(DroneState next) {
        states.merge(next.droneId(), next, (current, n) -> n.isOlderThan(current) ? current : n);
    }

    private void handle(SiteEvent event) {
        switch (event) {
            case SiteEvent.StateChanged s -> accept(s.state());
            case SiteEvent.SteeringChanged s -> {
                synchronized (this) {
                    steering = s.steering();
                }
            }
            case SiteEvent.CommandAcked a -> {
                CompletableFuture<Optional<String>> answer = waiting.get(a.id());
                if (answer != null) answer.complete(Optional.ofNullable(a.error()));
            }
            case SiteEvent.SightingChanged s -> {
                if (reviews.size() >= MAX_REVIEWS) reviews.keySet().stream().findFirst().ifPresent(reviews::remove);
                reviews.put(s.sighting().id(), s.sighting().status());
                consoles.forEach(c -> c.send(new ServerMessage.SightingUpdate(s.sighting())));
            }
        }
    }
}
