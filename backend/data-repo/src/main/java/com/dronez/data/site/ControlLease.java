package com.dronez.data.site;

import com.dronez.data.auth.Caller;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Control of a site stays with whoever commanded last, for a minute after their last command. */
public final class ControlLease {
    public static final int SECONDS = 60;

    private ControlLease() {}

    /** Empty when the caller now holds control; otherwise who does. */
    public static Optional<String> take(JdbcClient q, Caller caller, String siteId) {
        boolean held = q.sql("""
                        INSERT INTO control_leases AS l (tenant_id, site_id, username, holder, expires_at)
                        VALUES (:tenant, :site, :username, :holder, now() + make_interval(secs => :seconds))
                        ON CONFLICT (tenant_id, site_id) DO UPDATE
                           SET username = excluded.username, holder = excluded.holder, expires_at = excluded.expires_at
                         WHERE l.username = excluded.username OR l.expires_at < now()
                        RETURNING site_id""")
                .param("tenant", caller.tenantId()).param("site", siteId).param("username", caller.username())
                .param("holder", caller.describe()).param("seconds", SECONDS).query(String.class).optional().isPresent();
        return held ? Optional.empty()
                : Optional.of(q.sql("SELECT holder FROM control_leases WHERE site_id = :site").param("site", siteId)
                        .query(String.class).optional().orElse("Another operator"));
    }
}
