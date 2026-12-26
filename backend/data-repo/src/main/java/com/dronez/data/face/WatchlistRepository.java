package com.dronez.data.face;

import java.sql.Timestamp;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.StringJoiner;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** People the organisation may look for. Every method runs inside the caller's tenant transaction. */
@Repository
public class WatchlistRepository {
    public record Watchlist(String id, String name, int subjects) {}

    public record Subject(String id, String watchlistId, String watchlistName, String legalBasis, String createdBy,
                          long createdAt, long expiresAt) {}

    /** @param model which model made the vector: vectors from different models must never be compared */
    public record Enrolment(String id, String watchlistId, String legalBasis, String createdBy, long expiresAt,
                            String model, float[] embedding, byte[] photo) {}

    public enum Outcome { OK, EXISTS, NO_WATCHLIST }

    /**
     * Closest unexpired person on a watchlist this site was given. An exact scan: with an approximate index the
     * tenant and expiry filters could hide the right answer, and lists are small.
     */
    public Optional<GalleryHit> closest(JdbcClient q, String siteId, String model, float[] embedding) {
        return q.sql("""
                        SELECT f.subject_id, w.name AS list, 1 - (f.embedding <=> CAST(:face AS vector)) AS similarity
                          FROM subject_faces f
                          JOIN subjects p ON p.tenant_id = f.tenant_id AND p.id = f.subject_id AND p.expires_at > now()
                          JOIN site_watchlists sw ON sw.tenant_id = p.tenant_id AND sw.watchlist_id = p.watchlist_id AND sw.site_id = :site
                          JOIN watchlists w ON w.tenant_id = p.tenant_id AND w.id = p.watchlist_id
                         WHERE f.model = :model
                         ORDER BY f.embedding <=> CAST(:face AS vector) LIMIT 1""")
                .param("face", toVector(embedding)).param("site", siteId).param("model", model)
                .query((r, i) -> new GalleryHit(r.getString(1), r.getString(2), r.getDouble(3))).optional();
    }

    /** The enrolled faces of these people, by id. Whoever has expired or is unknown is missing. */
    public Map<String, float[]> faces(JdbcClient q, Collection<String> ids, String model) {
        Map<String, float[]> found = new HashMap<>();
        q.sql("""
                        SELECT f.subject_id, f.embedding::text FROM subject_faces f
                          JOIN subjects p ON p.tenant_id = f.tenant_id AND p.id = f.subject_id AND p.expires_at > now()
                         WHERE f.subject_id IN (:ids) AND f.model = :model""")
                .param("ids", ids).param("model", model).query(r -> {
                    found.put(r.getString(1), fromVector(r.getString(2)));
                });
        return found;
    }

    public Outcome enrol(JdbcClient q, String tenantId, Enrolment e) {
        boolean known = q.sql("SELECT EXISTS (SELECT FROM watchlists WHERE id = :id)").param("id", e.watchlistId()).query(Boolean.class).single();
        if (!known) return Outcome.NO_WATCHLIST;
        int added = q.sql("""
                        INSERT INTO subjects (tenant_id, id, watchlist_id, legal_basis, created_by, expires_at)
                        VALUES (:tenant, :id, :list, :basis, :by, :expires) ON CONFLICT DO NOTHING""")
                .param("tenant", tenantId).param("id", e.id()).param("list", e.watchlistId()).param("basis", e.legalBasis())
                .param("by", e.createdBy()).param("expires", new Timestamp(e.expiresAt())).update();
        if (added == 0) return Outcome.EXISTS;
        q.sql("""
                        INSERT INTO subject_faces (tenant_id, subject_id, model, embedding, photo)
                        VALUES (:tenant, :id, :model, CAST(:face AS vector), :photo)""")
                .param("tenant", tenantId).param("id", e.id()).param("model", e.model())
                .param("face", toVector(e.embedding())).param("photo", e.photo()).update();
        return Outcome.OK;
    }

    /** Also erases the person's sightings and their pictures. */
    public boolean delete(JdbcClient q, String id) {
        return q.sql("DELETE FROM subjects WHERE id = :id").param("id", id).update() > 0;
    }

    public List<Watchlist> watchlists(JdbcClient q) {
        return q.sql("""
                        SELECT w.id, w.name, (SELECT count(*) FROM subjects s WHERE s.watchlist_id = w.id) AS subjects
                          FROM watchlists w ORDER BY w.name""")
                .query((r, i) -> new Watchlist(r.getString(1), r.getString(2), r.getInt(3))).list();
    }

    public List<Subject> subjects(JdbcClient q) {
        return q.sql("""
                        SELECT p.*, w.name AS watchlist_name FROM subjects p
                          JOIN watchlists w ON w.tenant_id = p.tenant_id AND w.id = p.watchlist_id
                         ORDER BY p.created_at DESC LIMIT 1000""")
                .query((r, i) -> new Subject(r.getString("id"), r.getString("watchlist_id"), r.getString("watchlist_name"),
                        r.getString("legal_basis"), r.getString("created_by"), r.getTimestamp("created_at").getTime(),
                        r.getTimestamp("expires_at").getTime()))
                .list();
    }

    private static float[] fromVector(String text) {
        String[] parts = text.substring(1, text.length() - 1).split(",");
        float[] out = new float[parts.length];
        for (int i = 0; i < out.length; i++) out[i] = Float.parseFloat(parts[i]);
        return out;
    }

    private static String toVector(float[] v) {
        StringJoiner out = new StringJoiner(",", "[", "]");
        for (float x : v) out.add(Float.toString(x));
        return out.toString();
    }
}
