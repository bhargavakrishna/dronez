package com.dronez.it;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.dronez.common.event.DroneRef;
import com.dronez.data.Retention;
import com.dronez.data.TenantDb;
import com.dronez.common.Tokens;
import com.dronez.data.auth.Passwords;
import com.dronez.data.auth.SessionRepository;
import com.dronez.data.face.GalleryHit;
import com.dronez.data.face.Match;
import com.dronez.data.face.SightingRepository;
import com.dronez.data.face.SightingRepository.Recorded;
import com.dronez.data.provision.DemoData;
import com.dronez.data.provision.Provisioner;
import com.dronez.data.provision.TenantFile;
import com.dronez.data.provision.TenantFile.Center;
import com.dronez.data.provision.TenantFile.User;
import com.dronez.common.model.OperatorRole;
import com.dronez.common.model.ReviewStatus;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

/** Organisations are kept apart by the database itself, not only by the code. */
class TenancyIT {
    private static Cluster cluster;
    private static Cluster.Node node;
    private static TenantDb db;

    @BeforeAll
    static void start() {
        cluster = new Cluster();
        node = cluster.ingest();
        db = node.get(TenantDb.class);
        Cluster.loadDemo(node);
    }

    @AfterAll
    static void stop() {
        cluster.close();
    }

    private static List<String> sites(String tenant) {
        return db.tenant(tenant, q -> q.sql("SELECT id FROM sites ORDER BY id").query(String.class).list());
    }

    private static void update(String tenant, String sql) {
        db.inTenant(tenant, q -> q.sql(sql).update());
    }

    @Test
    void everyTenantTableIsProtected() {
        List<String> open = db.system(q -> q.sql("""
                SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id'
                 WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND NOT c.relrowsecurity""").query(String.class).list());
        assertThat(open).containsExactly("sessions");
        for (String table : List.of("sessions", "tenants", "video_tickets")) {
            assertThatThrownBy(() -> update("demo", "DELETE FROM " + table)).rootCause().hasMessageContaining("permission denied");
        }
    }

    @Test
    void showsOnlyItsOwnRowsAndNothingWithoutATenant() {
        assertThat(sites("demo")).containsExactly("blr-perimeter", "hosur-wh7");
        assertThat(sites("acme")).containsExactly("acme-yard");
        assertThat(sites("")).isEmpty();
    }

    @Test
    void refusesToTouchAnotherTenantOrTheAuditTrail() {
        assertThatThrownBy(() -> update("demo", "INSERT INTO audit_log (tenant_id, actor, action) VALUES ('acme', 'x', 'y')"))
                .rootCause().hasMessageContaining("row-level security");
        assertThat(db.<Integer>tenant("acme", q -> q.sql("UPDATE drones SET epoch = 99 WHERE id = 'UAV-01'").update())).isZero();
        for (String sql : List.of("DELETE FROM audit_log", "UPDATE audit_log SET actor = 'x'")) {
            assertThatThrownBy(() -> update("demo", sql)).rootCause().hasMessageContaining("permission denied");
        }
    }

    @Test
    void refusesToStartWithTheOwnersLoginOrWithout() {
        assertThatThrownBy(() -> cluster.ingest("--dronez.database.url=" + cluster.adminUrl))
                .rootCause().hasMessageContaining("row-level security");
        assertThatThrownBy(() -> cluster.ingest("--dronez.database.url=")).rootCause().hasMessageContaining("together");
    }

    @Test
    void checksOrganisationFiles() {
        Provisioner p = node.get(Provisioner.class);
        TenantFile badId = new TenantFile("Bad Id", "x", null, null, null, null, List.of(), null, List.of());
        assertThatThrownBy(() -> p.apply(badId)).hasMessageContaining("id");
        TenantFile foreign = new TenantFile("acme", "Acme", null, null, null, null, List.of(), List.of(new Center("hq", "HQ", List.of("blr-perimeter"))), List.of());
        assertThatThrownBy(() -> p.apply(foreign)).rootCause().hasMessageContaining("foreign key");
        TenantFile boundAdmin = new TenantFile("demo", "Demo", null, null, null, null, List.of(), null,
                List.of(new User("a1", "A", OperatorRole.ADMIN, DemoData.PASSWORD_HASH, "hosur", null)));
        assertThatThrownBy(() -> p.apply(boundAdmin)).hasMessageContaining("whole organisation");
        assertThatThrownBy(() -> p.setDroneKey("acme", "UAV-01", Provisioner.newDeviceKey())).hasMessageContaining("No drone");
        assertThatThrownBy(() -> Provisioner.refuseDemoSecrets(DemoData.DEMO)).hasMessageContaining("demo password");
    }

    @Test
    void neverAcceptsADamagedPasswordRecord() {
        assertThat(Passwords.verify(Cluster.PASSWORD, DemoData.PASSWORD_HASH)).isTrue();
        assertThat(Passwords.verify("correct horse battery", Passwords.hash("correct horse battery"))).isTrue();
        for (String bad : List.of("scrypt:16384:8:1:AAAA:AAAA", "scrypt:3:8:1:AAAA:" + "A".repeat(43) + "=", "scrypt:99999999:8:1:AAAA:" + "A".repeat(43) + "=", "x")) {
            assertThat(Passwords.verify("x", bad)).isFalse();
        }
        assertThat(Passwords.verify("x", null)).isFalse();
    }

    @Test
    void aNewPasswordEndsOpenSessions() {
        SessionRepository sessions = node.get(SessionRepository.class);
        Provisioner p = node.get(Provisioner.class);
        String token = Tokens.hash(sessions.login("acme", "operator", Cluster.PASSWORD, Duration.ofHours(1)).orElseThrow().token());
        p.apply(withPassword(DemoData.PASSWORD_HASH));
        assertThat(sessions.resolve(token)).isPresent();
        p.apply(withPassword(Passwords.hash("another password")));
        assertThat(sessions.resolve(token)).isEmpty();
    }

    private static TenantFile withPassword(String hash) {
        return new TenantFile("acme", "Acme", null, null, null, null, List.of(), null, List.of(new User("operator", "A", OperatorRole.OPERATOR, hash, null, null)));
    }

    private static Recorded see(long msAgo) {
        long at = System.currentTimeMillis() - msAgo;
        return node.get(SightingRepository.class).record(new DroneRef("demo", Cluster.SITE, "UAV-01", 1),
                new Match(new GalleryHit("WL-9", "Trespass notice", 0.6), 3, at, at, null, new byte[] {1}, new byte[] {2}));
    }

    @Test
    void asksAgainWhenAPersonWhoWasRuledOutComesBackLater() {
        Cluster.sql(node, "INSERT INTO subjects VALUES ('demo', 'WL-9', 'trespass', 'test', 'admin', now(), now() + interval '1 day')");
        Recorded first = see(120_000);
        assertThat(see(110_000).created()).isFalse();
        Cluster.sql(node, "UPDATE sightings SET status = 'rejected'");
        Recorded later = see(60_000);
        assertThat(later.created()).isTrue();
        assertThat(later.sighting().status()).isEqualTo(ReviewStatus.PENDING);
        assertThat(later.sighting().id()).isNotEqualTo(first.sighting().id());
        // Still standing in front of the camera: the same appearance, already judged.
        Cluster.sql(node, "UPDATE sightings SET status = 'rejected', last_seen = now() - interval '10 seconds' WHERE id = '" + later.sighting().id() + "'");
        assertThat(see(0).created()).isFalse();
        // Expiry removes the person together with their sightings.
        Cluster.sql(node, "UPDATE subjects SET expires_at = now() - interval '1 day'");
        node.get(Retention.class).purgeExpired();
        assertThat(db.<Long>system(q -> q.sql("SELECT count(*) FROM sightings").query(Long.class).single())).isZero();
    }
}
