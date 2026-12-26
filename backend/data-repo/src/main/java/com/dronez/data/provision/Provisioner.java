package com.dronez.data.provision;

import com.dronez.common.Messages;
import com.dronez.common.Tokens;
import com.dronez.data.Audit;
import com.dronez.data.TenantDb;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** Sets up organisations and drone keys. Used by the command line only. */
@Component
public class Provisioner {
    private static final String ACTOR = "provisioning";

    private final TenantDb db;

    Provisioner(TenantDb db) {
        this.db = db;
    }

    public static String newDeviceKey() {
        return "dz_" + Tokens.create();
    }

    /** Creates or updates an organisation. Things missing from the file are left alone, not deleted. */
    public void apply(TenantFile file) {
        TenantFile t = Messages.check(file);
        db.inSystem(q -> {
            q.sql("""
                            INSERT INTO tenants (id, name, ai_assist, sighting_retention_days, track_retention_days) VALUES (?, ?, ?, ?, ?)
                            ON CONFLICT (id) DO UPDATE SET name = excluded.name, ai_assist = excluded.ai_assist,
                              sighting_retention_days = excluded.sighting_retention_days, track_retention_days = excluded.track_retention_days""")
                    .params(t.id(), t.name(), t.aiAssist(), t.sightingRetentionDays(), t.trackRetentionDays()).update();
            t.watchlists().forEach(w -> q.sql("""
                            INSERT INTO watchlists (tenant_id, id, name) VALUES (?, ?, ?)
                            ON CONFLICT (tenant_id, id) DO UPDATE SET name = excluded.name""").params(t.id(), w.id(), w.name()).update());
            t.sites().forEach(s -> applySite(q, t.id(), s));
            t.commandCenters().forEach(c -> applyCenter(q, t.id(), c));
            t.users().forEach(u -> applyUser(q, t.id(), u));
            Audit.record(q, t.id(), ACTOR, "tenant_applied", Map.of());
        });
    }

    private static void applySite(JdbcClient q, String tenant, TenantFile.SiteEntry s) {
        q.sql("""
                        INSERT INTO sites (tenant_id, id, name, description, mission_kind, mission_label, lat, lon, geofence_m, face_recognition)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT (tenant_id, id) DO UPDATE SET name = excluded.name, description = excluded.description,
                          mission_kind = excluded.mission_kind, mission_label = excluded.mission_label, lat = excluded.lat,
                          lon = excluded.lon, geofence_m = excluded.geofence_m, face_recognition = excluded.face_recognition""")
                .params(tenant, s.id(), s.name(), s.description(), s.mission().kind(), s.mission().label(), s.lat(), s.lon(),
                        s.geofenceM(), s.faceRecognition()).update();
        q.sql("DELETE FROM site_watchlists WHERE tenant_id = ? AND site_id = ?").params(tenant, s.id()).update();
        s.watchlists().forEach(w ->
                q.sql("INSERT INTO site_watchlists (tenant_id, site_id, watchlist_id) VALUES (?, ?, ?)").params(tenant, s.id(), w).update());
        s.drones().forEach(d -> q.sql("""
                        INSERT INTO drones (tenant_id, id, site_id) VALUES (?, ?, ?)
                        ON CONFLICT (tenant_id, id) DO UPDATE SET site_id = excluded.site_id""").params(tenant, d, s.id()).update());
    }

    private static void applyCenter(JdbcClient q, String tenant, TenantFile.Center c) {
        q.sql("""
                        INSERT INTO command_centers (tenant_id, id, name) VALUES (?, ?, ?)
                        ON CONFLICT (tenant_id, id) DO UPDATE SET name = excluded.name""").params(tenant, c.id(), c.name()).update();
        q.sql("DELETE FROM center_sites WHERE tenant_id = ? AND center_id = ?").params(tenant, c.id()).update();
        c.sites().forEach(s ->
                q.sql("INSERT INTO center_sites (tenant_id, center_id, site_id) VALUES (?, ?, ?)").params(tenant, c.id(), s).update());
    }

    private static void applyUser(JdbcClient q, String tenant, TenantFile.User u) {
        // A new password signs the user out everywhere: it is often changed because someone else had the old one.
        q.sql("""
                        DELETE FROM sessions s USING users u WHERE u.tenant_id = s.tenant_id AND u.username = s.username
                           AND s.tenant_id = :tenant AND s.username = :username AND u.password_hash <> :hash""")
                .param("tenant", tenant).param("username", u.username()).param("hash", u.passwordHash()).update();
        q.sql("""
                        INSERT INTO users (tenant_id, username, display_name, role, password_hash, center_id, disabled)
                        VALUES (:tenant, :username, :name, :role, :hash, :center, :disabled)
                        ON CONFLICT (tenant_id, username) DO UPDATE SET display_name = excluded.display_name, role = excluded.role,
                          password_hash = excluded.password_hash, center_id = excluded.center_id, disabled = excluded.disabled""")
                .param("tenant", tenant).param("username", u.username()).param("name", u.displayName())
                .param("role", u.role().name().toLowerCase()).param("hash", u.passwordHash())
                .param("center", u.commandCenter()).param("disabled", u.disabled()).update();
    }

    /** Installs a key (any old one stops working within seconds), or revokes with null. */
    public void setDroneKey(String tenant, String drone, String key) {
        db.inSystem(q -> {
            int changed = q.sql("UPDATE drones SET key_hash = :hash WHERE tenant_id = :tenant AND id = :drone")
                    .param("hash", key == null ? null : Tokens.hash(key)).param("tenant", tenant).param("drone", drone).update();
            if (changed == 0) throw new IllegalArgumentException("No drone " + drone + " in " + tenant);
            Audit.record(q, tenant, ACTOR, key == null ? "drone_key_revoked" : "drone_key_issued", Map.of("droneId", drone));
        });
    }

    /** Whether the public demo accounts or drone key are in this database. */
    public boolean hasDemoSecrets() {
        return db.system(q -> q.sql("SELECT EXISTS (SELECT FROM users WHERE password_hash = ?) OR EXISTS (SELECT FROM drones WHERE key_hash = ?)")
                .params(DemoData.PASSWORD_HASH, Tokens.hash(DemoData.DEVICE_KEY)).query(Boolean.class).single());
    }

    /** The demo password is published in this repository, so it must never reach a real installation. */
    public static void refuseDemoSecrets(TenantFile file) {
        List<String> bad = file.users().stream().filter(u -> DemoData.PASSWORD_HASH.equals(u.passwordHash()))
                .map(TenantFile.User::username).toList();
        if (!bad.isEmpty()) {
            throw new IllegalArgumentException("Public demo password used by " + bad + ". Make a new one with: hash-password");
        }
    }
}
