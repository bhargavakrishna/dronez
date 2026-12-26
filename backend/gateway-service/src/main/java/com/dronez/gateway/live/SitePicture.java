package com.dronez.gateway.live;

import com.dronez.common.model.Alert;
import com.dronez.common.model.AlertKind;
import com.dronez.common.model.Command;
import com.dronez.common.model.Detection;
import com.dronez.common.model.DroneRole;
import com.dronez.common.model.DroneState;
import com.dronez.common.model.Formation;
import com.dronez.common.model.Limits;
import com.dronez.common.model.ReviewStatus;
import com.dronez.common.model.ServerMessage.Snapshot;
import com.dronez.common.model.Severity;
import com.dronez.common.model.Site;
import com.dronez.common.model.Steering;
import com.dronez.common.model.TrackStatus;
import com.dronez.data.site.SiteInfo;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;

/** Works out what a console should show for a site from what is known about its drones. No state of its own. */
public final class SitePicture {
    /** After this, what an offline drone last saw is history (see the sightings list), not a current alert. */
    private static final long LAST_SEEN_MS = 60_000;

    private SitePicture() {}

    static Snapshot snapshot(SiteInfo site, List<DroneState> states, Steering steering, Map<UUID, ReviewStatus> reviews, long now) {
        List<Alert> alerts = alerts(states, now).stream().sorted(Comparator.comparing(Alert::severity).thenComparing(Alert::id)).toList();
        List<Detection> detections = states.stream().filter(s -> now - s.at() < LAST_SEEN_MS)
                .flatMap(s -> s.detections().stream().map(d -> s.isOnline(now) ? d : d.asLost()))
                .map(d -> reviewed(d, reviews)).sorted(Comparator.comparing(Detection::severity))
                .limit(Limits.MAX_SNAPSHOT_DETECTIONS).toList();
        var target = steering.target() != null ? steering.target() : states.isEmpty() ? site.base() : states.getFirst().telemetry().position();
        return new Snapshot(now / 1000.0, health(states, alerts), Formation.V, steering.constraints(), target, site.base(),
                states.stream().map(s -> s.telemetry().withLink(s.isOnline(now), s.at())).toList(), List.of(), alerts, detections);
    }

    public static Site site(SiteInfo s, List<DroneState> states, long now) {
        List<DroneState> online = states.stream().filter(d -> d.isOnline(now)).toList();
        int reserve = (int) online.stream().filter(d -> d.telemetry().role() == DroneRole.RESERVE).count();
        int tracking = (int) online.stream().flatMap(d -> d.detections().stream()).filter(d -> d.status() == TrackStatus.TRACKING).count();
        return new Site(s.id(), s.name(), s.description(), new Site.Mission(s.missionKind(), s.missionLabel()), s.location(),
                online.size() - reserve, reserve, tracking, health(states, alerts(states, now)));
    }

    private static List<Alert> alerts(List<DroneState> states, long now) {
        return states.stream().flatMap(s -> alerts(s, now)).toList();
    }

    private static Stream<Alert> alerts(DroneState s, long now) {
        var t = s.telemetry();
        String id = s.droneId();
        // Old vitals say nothing about now: the lost link is the only honest alert.
        if (!s.isOnline(now)) {
            long ago = Math.round((now - s.at()) / 1000.0);
            String since = ago < 120 ? ago + " s" : Math.round(ago / 60.0) + " min";
            return Stream.of(new Alert(id + ":link_loss", id, AlertKind.LINK_LOSS, Severity.CRITICAL, "No contact for " + since, null));
        }
        if (t.role() == DroneRole.RESERVE) return Stream.empty();
        return Stream.of(
                alert(id, AlertKind.LOW_BATTERY, level(-t.battery(), -30, -15), "Battery %.0f%%", t.battery()),
                alert(id, AlertKind.GPS_DRIFT, level(t.gpsErrorM(), 5, 10), "GPS error ±%.1f m", t.gpsErrorM()),
                t.reportsMotorHealth()
                        ? alert(id, AlertKind.MOTOR_DEGRADATION, level(-t.motorHealth(), -0.7, -0.4), "Motor health %.0f%%", t.motorHealth() * 100)
                        : Stream.<Alert>empty()).flatMap(a -> a);
    }

    private static Stream<Alert> alert(String drone, AlertKind kind, Severity severity, String message, double value) {
        if (severity == null) return Stream.empty();
        return Stream.of(new Alert(drone + ":" + kind.name().toLowerCase(Locale.ROOT), drone, kind, severity, String.format(Locale.ROOT, message, value),
                new Alert.Action("Return " + drone + " to base", new Command.ReturnToBase(drone))));
    }

    private static Severity level(double v, double warn, double critical) {
        return v >= critical ? Severity.CRITICAL : v >= warn ? Severity.WARNING : null;
    }

    private static int health(List<DroneState> states, List<Alert> alerts) {
        if (states.isEmpty()) return 0;
        double penalty = alerts.stream().mapToInt(a -> a.severity() == Severity.CRITICAL ? 60 : 20).sum();
        return Math.max(0, (int) Math.round(100 - penalty / states.size()));
    }

    private static Detection reviewed(Detection d, Map<UUID, ReviewStatus> reviews) {
        ReviewStatus review = d.face() == null || d.face().sightingId() == null ? null : reviews.get(d.face().sightingId());
        return review == null ? d : d.withReview(review);
    }
}
