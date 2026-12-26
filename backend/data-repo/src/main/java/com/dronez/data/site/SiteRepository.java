package com.dronez.data.site;

import com.dronez.common.Json;
import com.dronez.common.model.Command;
import com.dronez.common.model.DroneState;
import com.dronez.common.model.GeoPosition;
import com.dronez.common.model.Steering;
import com.dronez.common.model.SwarmConstraints;
import com.dronez.data.auth.Caller;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Sites, and the drones on them. Every method runs inside the caller's tenant transaction. */
@Repository
public class SiteRepository {
    /**
     * THE site access rule: a user's command centre must have been granted the site. Row-level security keeps
     * organisations apart; this keeps centres inside one organisation apart.
     */
    private static final String VISIBLE = """
            (CAST(:center AS text) IS NULL OR EXISTS (
              SELECT FROM center_sites g WHERE g.site_id = s.id AND g.center_id = :center))""";

    public record SiteDrone(String siteId, DroneState state) {}

    public record TrackPoint(long at, double lat, double lon, double alt) {}

    public Optional<SiteInfo> find(JdbcClient q, Caller caller, String siteId) {
        return q.sql("SELECT s.* FROM sites s WHERE s.id = :id AND " + VISIBLE)
                .param("id", siteId).param("center", caller.centerId()).query(SiteRepository::toSite).optional();
    }

    public List<SiteInfo> list(JdbcClient q, Caller caller) {
        return q.sql("SELECT s.* FROM sites s WHERE " + VISIBLE + " ORDER BY s.name")
                .param("center", caller.centerId()).query(SiteRepository::toSite).list();
    }

    /** Last known state of every drone this user may see. */
    public List<SiteDrone> visibleDrones(JdbcClient q, Caller caller) {
        return q.sql("""
                        SELECT d.site_id, d.last_state FROM drones d JOIN sites s ON s.tenant_id = d.tenant_id AND s.id = d.site_id
                         WHERE d.last_state IS NOT NULL AND %s ORDER BY d.site_id, d.id""".formatted(VISIBLE))
                .param("center", caller.centerId())
                .query((r, i) -> new SiteDrone(r.getString("site_id"), Json.read(r.getString("last_state"), DroneState.class)))
                .list();
    }

    public Map<String, List<DroneState>> visibleStates(JdbcClient q, Caller caller) {
        return visibleDrones(q, caller).stream().collect(Collectors.groupingBy(SiteDrone::siteId,
                Collectors.mapping(SiteDrone::state, Collectors.toList())));
    }

    public List<DroneState> states(JdbcClient q, String siteId) {
        return q.sql("SELECT last_state FROM drones WHERE site_id = :site AND last_state IS NOT NULL ORDER BY id")
                .param("site", siteId).query((r, i) -> Json.read(r.getString(1), DroneState.class)).list();
    }

    public boolean hasDrone(JdbcClient q, String siteId, String droneId) {
        return q.sql("SELECT EXISTS (SELECT FROM drones WHERE id = :drone AND site_id = :site)")
                .param("drone", droneId).param("site", siteId).query(Boolean.class).single();
    }

    public List<TrackPoint> track(JdbcClient q, String siteId, String droneId, int minutes) {
        return q.sql("""
                        SELECT at, lat, lon, alt FROM (
                          SELECT * FROM track_points WHERE site_id = :site AND drone_id = :drone
                             AND at > now() - make_interval(mins => :minutes)
                          ORDER BY at DESC LIMIT 5000) t ORDER BY at""")
                .param("site", siteId).param("drone", droneId).param("minutes", minutes)
                .query((r, i) -> new TrackPoint(r.getTimestamp("at").getTime(), r.getDouble("lat"), r.getDouble("lon"), r.getDouble("alt")))
                .list();
    }

    public Steering steering(JdbcClient q, String siteId) {
        return q.sql("SELECT live_constraints, live_target FROM sites WHERE id = :site")
                .param("site", siteId).query(SiteRepository::toSteering).optional().orElse(new Steering(null, null));
    }

    /** Stores what a confirmed command changed. Empty = nothing a later viewer needs to know. */
    public Optional<Steering> saveSteering(JdbcClient q, String siteId, Command command) {
        return switch (command) {
            case Command.SetConstraints c -> update(q, siteId, "live_constraints", c.constraints());
            case Command.MoveTo m -> update(q, siteId, "live_target", m.position().toPosition());
            case Command.ReturnToBase r -> update(q, siteId, "live_target", null);
            case Command.SetGimbal g -> Optional.empty();
            case Command.SetFormation f -> Optional.empty();
            case Command.SwapWithReserve s -> Optional.empty();
        };
    }

    /** {@code column} is one of the two constants above, never input. */
    private static Optional<Steering> update(JdbcClient q, String siteId, String column, Object value) {
        return q.sql("UPDATE sites SET " + column + " = CAST(:value AS jsonb) WHERE id = :site RETURNING live_constraints, live_target")
                .param("value", value == null ? null : Json.text(value)).param("site", siteId)
                .query(SiteRepository::toSteering).optional();
    }

    private static Steering toSteering(ResultSet r, int i) throws SQLException {
        String constraints = r.getString(1);
        String target = r.getString(2);
        return new Steering(constraints == null ? null : Json.read(constraints, SwarmConstraints.class),
                target == null ? null : Json.read(target, GeoPosition.class));
    }

    private static SiteInfo toSite(ResultSet r, int i) throws SQLException {
        return new SiteInfo(r.getString("id"), r.getString("name"), r.getString("description"), r.getString("mission_kind"),
                r.getString("mission_label"), r.getDouble("lat"), r.getDouble("lon"), r.getInt("geofence_m"));
    }
}
