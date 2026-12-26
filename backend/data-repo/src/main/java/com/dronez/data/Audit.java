package com.dronez.data;

import com.dronez.common.Json;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.simple.JdbcClient;

public final class Audit {
    private Audit() {}

    public record Entry(String at, String actor, String action, Map<?, ?> detail) {}

    /** Same transaction as the action it records: an action that cannot be audited does not happen. */
    public static void record(JdbcClient q, String tenantId, String actor, String action, Map<String, ?> detail) {
        q.sql("INSERT INTO audit_log (tenant_id, actor, action, detail) VALUES (:tenant, :actor, :action, CAST(:detail AS jsonb))")
                .param("tenant", tenantId).param("actor", actor).param("action", action).param("detail", Json.text(detail)).update();
    }

    public static List<Entry> latest(JdbcClient q) {
        return q.sql("SELECT at, actor, action, detail FROM audit_log ORDER BY id DESC LIMIT 200")
                .query((r, i) -> new Entry(r.getTimestamp("at").toInstant().toString(), r.getString("actor"),
                        r.getString("action"), Json.read(r.getString("detail"), Map.class)))
                .list();
    }
}
