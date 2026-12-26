package com.dronez.data.drone;

import com.dronez.common.Json;
import com.dronez.common.Tokens;
import com.dronez.common.event.DroneRef;
import com.dronez.common.model.DroneState;
import com.dronez.data.TenantDb;
import java.sql.Timestamp;
import java.util.Optional;
import org.springframework.stereotype.Repository;

@Repository
public class DroneRepository {
    private final TenantDb db;

    DroneRepository(TenantDb db) {
        this.db = db;
    }

    /** The key alone decides which drone this is. */
    public Optional<DroneIdentity> identify(String key) {
        String hash = Tokens.hash(key);
        return db.system(q -> q.sql("""
                        UPDATE drones d SET epoch = d.epoch + 1 FROM tenants t, sites s
                         WHERE d.key_hash = :hash AND t.id = d.tenant_id AND NOT t.disabled
                           AND s.tenant_id = d.tenant_id AND s.id = d.site_id
                        RETURNING d.tenant_id, d.site_id, d.id, d.epoch, s.face_recognition""")
                .param("hash", hash)
                .query((r, i) -> new DroneIdentity(
                        new DroneRef(r.getString(1), r.getString(2), r.getString(3), r.getInt(4)), hash, r.getBoolean(5)))
                .optional());
    }

    /**
     * Rechecked on a timer, whatever the drone is or is not sending: a revoked key, a disabled organisation, a
     * moved drone or a changed face-recognition setting must all end this connection.
     */
    public boolean isStillValid(DroneIdentity d) {
        return db.system(q -> q.sql("""
                        SELECT EXISTS (SELECT FROM drones d
                          JOIN tenants t ON t.id = d.tenant_id
                          JOIN sites s ON s.tenant_id = d.tenant_id AND s.id = d.site_id
                         WHERE d.tenant_id = :tenant AND d.id = :drone AND d.key_hash = :hash AND d.epoch = :epoch
                           AND d.site_id = :site AND s.face_recognition = :faces AND NOT t.disabled)""")
                .param("tenant", d.ref().tenantId()).param("drone", d.ref().droneId()).param("hash", d.keyHash())
                .param("epoch", d.ref().epoch()).param("site", d.ref().siteId()).param("faces", d.faceRecognition())
                .query(Boolean.class).single());
    }

    /** false = the key was revoked or a newer connection took over. */
    public boolean save(DroneIdentity d, DroneState state) {
        var p = state.telemetry().position();
        return db.tenant(d.ref().tenantId(), q -> q.sql("""
                        WITH owned AS (
                          UPDATE drones SET last_state = CAST(:state AS jsonb), last_seen = :at
                           WHERE id = :drone AND epoch = :epoch AND key_hash = :hash RETURNING tenant_id, id, site_id
                        ), point AS (
                          INSERT INTO track_points (tenant_id, drone_id, site_id, at, lat, lon, alt)
                          SELECT tenant_id, id, site_id, :at, :lat, :lon, :alt FROM owned ON CONFLICT DO NOTHING
                        ) SELECT id FROM owned""")
                .param("state", Json.text(state)).param("at", new Timestamp(state.at())).param("drone", d.ref().droneId())
                .param("epoch", d.ref().epoch()).param("hash", d.keyHash())
                .param("lat", p.lat()).param("lon", p.lon()).param("alt", p.alt())
                .query(String.class).optional().isPresent());
    }
}
