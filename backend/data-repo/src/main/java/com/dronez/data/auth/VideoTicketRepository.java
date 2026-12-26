package com.dronez.data.auth;

import com.dronez.common.Tokens;
import com.dronez.data.TenantDb;
import java.sql.Timestamp;
import java.util.Optional;
import org.springframework.stereotype.Repository;

/** Single-use tickets, because an {@code <img>} cannot send a session header. */
@Repository
public class VideoTicketRepository {
    private final TenantDb db;

    VideoTicketRepository(TenantDb db) {
        this.db = db;
    }

    public record Ticket(String tokenHash, String siteId, String droneId) {}

    public String issue(Ticket t, long expiresAt) {
        String secret = Tokens.create();
        db.inSystem(q -> q.sql("""
                        INSERT INTO video_tickets (ticket_hash, token_hash, site_id, drone_id, expires_at)
                        VALUES (:hash, :token, :site, :drone, :expires)""")
                .param("hash", Tokens.hash(secret)).param("token", t.tokenHash()).param("site", t.siteId())
                .param("drone", t.droneId()).param("expires", new Timestamp(expiresAt)).update());
        return secret;
    }

    public Optional<Ticket> redeem(String secret) {
        return db.system(q -> q.sql("""
                        DELETE FROM video_tickets WHERE ticket_hash = :hash AND expires_at > now()
                        RETURNING token_hash, site_id, drone_id""")
                .param("hash", Tokens.hash(secret))
                .query((r, i) -> new Ticket(r.getString(1), r.getString(2), r.getString(3))).optional());
    }
}
