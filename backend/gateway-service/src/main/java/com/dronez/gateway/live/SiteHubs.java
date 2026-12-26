package com.dronez.gateway.live;

import com.dronez.data.TenantDb;
import com.dronez.data.face.SightingRepository;
import com.dronez.data.site.SiteInfo;
import com.dronez.data.site.SiteRepository;
import com.dronez.messaging.Bus;
import com.dronez.server.Heartbeat;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.locks.ReentrantLock;
import org.springframework.stereotype.Component;

/** Opens a hub when the first console here watches a site, and closes it when the last one leaves. */
@Component
class SiteHubs {
    private final Map<String, Shared> open = new ConcurrentHashMap<>();
    private final TenantDb db;
    private final Bus bus;
    private final SiteRepository sites;
    private final SightingRepository sightings;
    private final Heartbeat heartbeat;

    SiteHubs(TenantDb db, Bus bus, SiteRepository sites, SightingRepository sightings, Heartbeat heartbeat) {
        this.db = db;
        this.bus = bus;
        this.sites = sites;
        this.sightings = sightings;
        this.heartbeat = heartbeat;
    }

    record Lease(SiteHub hub, Runnable release) {}

    private static final class Shared {
        private final ReentrantLock lock = new ReentrantLock();
        /** Changed only inside {@code open.compute}. */
        private int users;
        private SiteHub hub;
    }

    Lease acquire(String tenantId, SiteInfo site) {
        String key = tenantId + "/" + site.id();
        Shared shared = open.compute(key, (k, s) -> {
            Shared entry = s == null ? new Shared() : s;
            entry.users++;
            return entry;
        });
        AtomicBoolean released = new AtomicBoolean();
        Runnable release = () -> {
            if (released.compareAndSet(false, true)) leave(key, shared);
        };
        shared.lock.lock();
        try {
            if (shared.hub == null) shared.hub = new SiteHub(db, bus, sites, sightings, heartbeat, tenantId, site);
            return new Lease(shared.hub, release);
        } catch (RuntimeException e) {
            release.run();
            throw e;
        } finally {
            shared.lock.unlock();
        }
    }

    private void leave(String key, Shared shared) {
        Shared left = open.computeIfPresent(key, (k, s) -> --s.users == 0 ? null : s);
        if (left != null) return;
        shared.lock.lock();
        try {
            if (shared.hub != null) shared.hub.close();
        } finally {
            shared.lock.unlock();
        }
    }
}
