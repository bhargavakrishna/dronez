package com.dronez.data;

import org.springframework.stereotype.Component;

/** Deletes everything past its keep-until date: expired people (and their sightings), old sightings, old tracks. */
@Component
public class Retention {
    private static final long LOCK = 7_265_002;

    private final TenantDb db;

    Retention(TenantDb db) {
        this.db = db;
    }

    /** Many nodes may call this at once; one does the work. */
    public void purgeExpired() {
        db.inSystem(q -> {
            if (!q.sql("SELECT pg_try_advisory_xact_lock(:lock)").param("lock", LOCK).query(Boolean.class).single()) return;
            q.sql("DELETE FROM sessions WHERE expires_at < now()").update();
            q.sql("DELETE FROM video_tickets WHERE expires_at < now()").update();
            q.sql("DELETE FROM subjects WHERE expires_at < now()").update();
            q.sql("""
                    DELETE FROM sightings s USING tenants t WHERE t.id = s.tenant_id
                       AND s.last_seen < now() - make_interval(days => t.sighting_retention_days)""").update();
            q.sql("""
                    DELETE FROM track_points p USING tenants t WHERE t.id = p.tenant_id
                       AND p.at < now() - make_interval(days => t.track_retention_days)""").update();
        });
    }
}
