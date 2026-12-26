package com.dronez.data.face;

import com.dronez.common.Json;
import com.dronez.common.event.DroneRef;
import com.dronez.common.model.Assessment;
import com.dronez.common.model.LatLon;
import com.dronez.common.model.ReviewStatus;
import com.dronez.common.model.Sighting;
import com.dronez.data.TenantDb;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.sql.Types;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.SqlParameterValue;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class SightingRepository {
    private static final String COLUMNS = " " + """
             s.id, s.site_id, s.drone_id, s.subject_id, s.list, s.similarity, s.samples, s.status,
             s.first_seen, s.last_seen, s.lat, s.lon, s.assessment, s.reviewed_by""";

    /**
     * The same person at the same site within 10 minutes is one sighting, so the queue is not flooded. Ruled out
     * once is not ruled out for ever: only the same unbroken appearance (30 s) stays quiet. Once reviewed, the
     * pictures the decision was based on are never replaced.
     */
    private static final String EXTEND = """
            UPDATE sightings s SET last_seen = :last, lat = COALESCE(:lat, s.lat), lon = COALESCE(:lon, s.lon),
                   samples = GREATEST(s.samples, :samples), similarity = GREATEST(s.similarity, :similarity),
                   original = CASE WHEN s.status = 'pending' AND :similarity > s.similarity THEN :original ELSE s.original END,
                   enhanced = CASE WHEN s.status = 'pending' AND :similarity > s.similarity THEN :enhanced ELSE s.enhanced END
             WHERE s.id = (SELECT id FROM sightings WHERE site_id = :site AND subject_id = :subject
                              AND last_seen > now() - interval '10 minutes'
                              AND (status <> 'rejected' OR last_seen > now() - interval '30 seconds')
                            ORDER BY last_seen DESC LIMIT 1)
            RETURNING""" + COLUMNS;

    private static final String INSERT = """
            INSERT INTO sightings AS s (tenant_id, site_id, drone_id, subject_id, list, similarity, samples,
                                        first_seen, last_seen, lat, lon, original, enhanced)
            VALUES (:tenant, :site, :drone, :subject, :list, :similarity, :samples, :first, :last, :lat, :lon, :original, :enhanced)
            RETURNING""" + COLUMNS;

    private final TenantDb db;

    SightingRepository(TenantDb db) {
        this.db = db;
    }

    public record Recorded(Sighting sighting, boolean created) {}

    public enum Picture { ORIGINAL, ENHANCED }

    public Recorded record(DroneRef drone, Match m) {
        String subject = m.hit().subjectId();
        Map<String, Object> values = values(drone, m);
        return db.tenant(drone.tenantId(), q -> {
            q.sql("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))")
                    .param("key", drone.tenantId() + "/" + drone.siteId() + "/" + subject).query((r, i) -> true).single();
            Optional<Sighting> seen = q.sql(EXTEND).params(values).query(SightingRepository::toSighting).optional();
            return seen.map(s -> new Recorded(s, false))
                    .orElseGet(() -> new Recorded(q.sql(INSERT).params(values).query(SightingRepository::toSighting).single(), true));
        });
    }

    private static Map<String, Object> values(DroneRef drone, Match m) {
        LatLon at = m.position();
        Map<String, Object> values = new TreeMap<>(Map.of(
                "tenant", drone.tenantId(), "site", drone.siteId(), "drone", drone.droneId(),
                "subject", m.hit().subjectId(), "list", m.hit().list(), "similarity", (float) m.hit().similarity(),
                "first", new Timestamp(m.firstAt()), "last", new Timestamp(m.lastAt()),
                "original", m.original(), "enhanced", m.enhanced()));
        values.put("samples", m.samples());
        values.put("lat", new SqlParameterValue(Types.DOUBLE, at == null ? null : at.lat()));
        values.put("lon", new SqlParameterValue(Types.DOUBLE, at == null ? null : at.lon()));
        return values;
    }

    public List<Sighting> latest(JdbcClient q, String siteId) {
        return q.sql("SELECT" + COLUMNS + " FROM sightings s WHERE s.site_id = :site ORDER BY s.last_seen DESC LIMIT 100")
                .param("site", siteId).query(SightingRepository::toSighting).list();
    }

    public Map<UUID, ReviewStatus> recentReviews(JdbcClient q, String siteId) {
        return q.sql("SELECT id, status FROM sightings WHERE site_id = :site AND last_seen > now() - interval '15 minutes'")
                .param("site", siteId)
                .query((r, i) -> Map.entry(r.getObject(1, UUID.class), status(r.getString(2)))).list()
                .stream().collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
    }

    public Optional<Sighting> find(JdbcClient q, UUID id) {
        return q.sql("SELECT" + COLUMNS + " FROM sightings s WHERE s.id = :id").param("id", id)
                .query(SightingRepository::toSighting).optional();
    }

    public byte[] picture(JdbcClient q, UUID id, Picture kind) {
        String column = kind == Picture.ORIGINAL ? "original" : "enhanced";
        return q.sql("SELECT " + column + " FROM sightings WHERE id = :id").param("id", id).query((r, i) -> r.getBytes(1)).single();
    }

    public Optional<byte[]> referencePhoto(JdbcClient q, String subjectId) {
        return q.sql("SELECT photo FROM subject_faces WHERE subject_id = :id").param("id", subjectId)
                .query((r, i) -> r.getBytes(1)).optional();
    }

    /** Empty = someone else already decided. */
    public Optional<Sighting> review(JdbcClient q, UUID id, ReviewStatus status, String by) {
        return q.sql("""
                        UPDATE sightings s SET status = :status, reviewed_by = :by, reviewed_at = now()
                         WHERE s.id = :id AND s.status = 'pending' RETURNING""" + COLUMNS)
                .param("status", status.name().toLowerCase()).param("by", by).param("id", id)
                .query(SightingRepository::toSighting).optional();
    }

    public Optional<Sighting> saveAssessment(String tenantId, UUID id, Assessment a) {
        return db.tenant(tenantId, q -> q.sql("UPDATE sightings s SET assessment = CAST(:a AS jsonb) WHERE s.id = :id RETURNING" + COLUMNS)
                .param("a", Json.text(a)).param("id", id).query(SightingRepository::toSighting).optional());
    }

    /** Has this organisation agreed to send match pictures to the vision model? */
    public boolean allowsAssessment(String tenantId) {
        Function<JdbcClient, Boolean> read = q -> q.sql("SELECT ai_assist FROM tenants WHERE id = :id")
                .param("id", tenantId).query(Boolean.class).optional().orElse(false);
        return db.system(read);
    }

    private static ReviewStatus status(String s) {
        return ReviewStatus.valueOf(s.toUpperCase());
    }

    private static Sighting toSighting(ResultSet r, int i) throws SQLException {
        Double lat = r.getObject("lat", Double.class);
        Double lon = r.getObject("lon", Double.class);
        String assessment = r.getString("assessment");
        double similarity = Math.round(Math.clamp(r.getDouble("similarity"), 0.0, 1.0) * 1000) / 1000.0;
        return new Sighting(r.getObject("id", UUID.class), r.getString("site_id"), r.getString("drone_id"), r.getString("subject_id"),
                r.getString("list"), similarity, r.getInt("samples"), status(r.getString("status")),
                r.getTimestamp("first_seen").getTime(), r.getTimestamp("last_seen").getTime(),
                lat == null || lon == null ? null : new LatLon(lat, lon),
                assessment == null ? null : Json.read(assessment, Assessment.class), r.getString("reviewed_by"));
    }
}
