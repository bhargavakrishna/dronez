package com.dronez.gateway.rest;

import com.dronez.common.model.DroneState;
import com.dronez.common.model.GeoPosition;
import com.dronez.common.model.Site;
import com.dronez.data.Audit;
import com.dronez.data.TenantDb;
import com.dronez.data.auth.Caller;
import com.dronez.data.site.SiteRepository;
import com.dronez.gateway.live.SitePicture;
import com.dronez.gateway.security.ApiException;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
class SiteController {
    private static final int MAX_MINUTES = 24 * 60;

    private final TenantDb db;
    private final SiteRepository sites;

    SiteController(TenantDb db, SiteRepository sites) {
        this.db = db;
        this.sites = sites;
    }

    record DroneLocation(String siteId, String droneId, boolean online, long lastSeenAt, GeoPosition position, double headingDeg, double battery) {}

    @GetMapping("/api/sites")
    Map<String, List<Site>> list(@AuthenticationPrincipal Caller caller) {
        long now = System.currentTimeMillis();
        return db.tenant(caller.tenantId(), q -> {
            Map<String, List<DroneState>> states = sites.visibleStates(q, caller);
            return Map.of("sites", sites.list(q, caller).stream()
                    .map(s -> SitePicture.site(s, states.getOrDefault(s.id(), List.of()), now)).toList());
        });
    }

    /** The console asks for recorded clips; this server only has live cameras. */
    @GetMapping("/api/media")
    Map<String, List<String>> media() {
        return Map.of("clips", List.of());
    }

    /** Every drone this user may see, across all their sites, with its latest position. */
    @GetMapping("/api/locations")
    Map<String, List<DroneLocation>> locations(@AuthenticationPrincipal Caller caller) {
        long now = System.currentTimeMillis();
        return Map.of("drones", db.tenant(caller.tenantId(), q -> sites.visibleDrones(q, caller)).stream().map(d -> {
            var t = d.state().telemetry();
            return new DroneLocation(d.siteId(), d.state().droneId(), d.state().isOnline(now), d.state().at(), t.position(), t.headingDeg(), t.battery());
        }).toList());
    }

    @GetMapping("/api/sites/{site}/drones/{drone}/track")
    Map<String, List<SiteRepository.TrackPoint>> track(@AuthenticationPrincipal Caller caller, @PathVariable String site, @PathVariable String drone,
                                                       @RequestParam(defaultValue = "30") int minutes) {
        if (minutes < 1 || minutes > MAX_MINUTES) throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid request: check \"minutes\"");
        return db.tenant(caller.tenantId(), q -> {
            if (sites.find(q, caller, site).isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "Unknown site");
            return Map.of("points", sites.track(q, site, drone, minutes));
        });
    }

    @GetMapping("/api/audit")
    Map<String, List<Audit.Entry>> audit(@AuthenticationPrincipal Caller caller) {
        return Map.of("entries", db.tenant(caller.tenantId(), Audit::latest));
    }
}
