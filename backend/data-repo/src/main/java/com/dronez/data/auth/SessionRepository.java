package com.dronez.data.auth;

import com.dronez.common.Tokens;
import com.dronez.common.model.Operator;
import com.dronez.common.model.OperatorRole;
import com.dronez.data.TenantDb;
import java.sql.Timestamp;
import java.time.Duration;
import java.util.Optional;
import org.springframework.stereotype.Repository;

/** Sessions are stored as hashes: any node can check them, and a leaked table cannot be replayed. */
@Repository
public class SessionRepository {
    private final TenantDb db;

    SessionRepository(TenantDb db) {
        this.db = db;
    }

    public record SignedIn(String token, Caller caller) {}

    public Optional<SignedIn> login(String tenantId, String username, String password, Duration ttl) {
        Optional<String> stored = db.system(q -> q.sql("""
                        SELECT u.password_hash FROM users u JOIN tenants t ON t.id = u.tenant_id
                         WHERE u.tenant_id = :tenant AND u.username = :username AND NOT u.disabled AND NOT t.disabled""")
                .param("tenant", tenantId).param("username", username).query(String.class).optional());
        if (!Passwords.verify(password, stored.orElse(null))) return Optional.empty();
        String token = Tokens.create();
        String hash = Tokens.hash(token);
        db.inSystem(q -> q.sql("INSERT INTO sessions (token_hash, tenant_id, username, expires_at) VALUES (:hash, :tenant, :username, :expires)")
                .param("hash", hash).param("tenant", tenantId).param("username", username)
                .param("expires", new Timestamp(System.currentTimeMillis() + ttl.toMillis())).update());
        return resolve(hash).map(caller -> new SignedIn(token, caller));
    }

    public Optional<Caller> resolve(String tokenHash) {
        return db.system(q -> q.sql("""
                        SELECT s.tenant_id, s.expires_at, u.username, u.display_name, u.role, u.center_id, c.name AS center_name
                          FROM sessions s
                          JOIN users u USING (tenant_id, username)
                          JOIN tenants t ON t.id = s.tenant_id
                          LEFT JOIN command_centers c ON c.tenant_id = u.tenant_id AND c.id = u.center_id
                         WHERE s.token_hash = :hash AND s.expires_at > now() AND NOT u.disabled AND NOT t.disabled""")
                .param("hash", tokenHash)
                .query((r, i) -> new Caller(r.getString("tenant_id"),
                        new Operator(r.getString("username"), r.getString("display_name"),
                                OperatorRole.valueOf(r.getString("role").toUpperCase())),
                        r.getString("center_id"), r.getString("center_name"), r.getTimestamp("expires_at").getTime(), tokenHash))
                .optional());
    }

    public void logout(String tokenHash) {
        db.inSystem(q -> q.sql("DELETE FROM sessions WHERE token_hash = :hash").param("hash", tokenHash).update());
    }
}
