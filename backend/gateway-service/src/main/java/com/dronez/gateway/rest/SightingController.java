package com.dronez.gateway.rest;

import com.dronez.common.event.SiteEvent;
import com.dronez.common.model.ReviewStatus;
import com.dronez.common.model.Sighting;
import com.dronez.data.Audit;
import com.dronez.data.TenantDb;
import com.dronez.data.auth.Caller;
import com.dronez.data.face.SightingRepository;
import com.dronez.data.face.SightingRepository.Picture;
import com.dronez.data.site.SiteRepository;
import com.dronez.gateway.security.ApiException;
import com.dronez.messaging.Bus;
import com.dronez.messaging.Channels;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** Possible matches, their pictures, and the operator's decision. */
@RestController
class SightingController {
    private final TenantDb db;
    private final Bus bus;
    private final SiteRepository sites;
    private final SightingRepository sightings;

    SightingController(TenantDb db, Bus bus, SiteRepository sites, SightingRepository sightings) {
        this.db = db;
        this.bus = bus;
        this.sites = sites;
        this.sightings = sightings;
    }

    record ReviewRequest(@NotNull ReviewStatus status) {}

    @GetMapping("/api/sites/{site}/sightings")
    Map<String, List<Sighting>> latest(@AuthenticationPrincipal Caller caller, @PathVariable String site) {
        return db.tenant(caller.tenantId(), q -> {
            if (sites.find(q, caller, site).isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "Unknown site");
            return Map.of("sightings", sightings.latest(q, site));
        });
    }

    @GetMapping("/api/sightings/{id}/image/{kind:original|enhanced}")
    ResponseEntity<byte[]> image(@AuthenticationPrincipal Caller caller, @PathVariable UUID id, @PathVariable String kind) {
        return jpeg(db.tenant(caller.tenantId(), q -> {
            visible(q, caller, id);
            recordView(q, caller, id, kind);
            return sightings.picture(q, id, Picture.valueOf(kind.toUpperCase(Locale.ROOT)));
        }));
    }

    /** The enrolled photo, reachable only through a sighting the operator has to judge. */
    @GetMapping("/api/sightings/{id}/reference")
    ResponseEntity<byte[]> reference(@AuthenticationPrincipal Caller caller, @PathVariable UUID id) {
        return jpeg(db.tenant(caller.tenantId(), q -> {
            Sighting s = visible(q, caller, id);
            recordView(q, caller, id, "reference");
            return sightings.referencePhoto(q, s.subjectId()).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "No photo on file"));
        }));
    }

    @PostMapping("/api/sightings/{id}/review")
    Map<String, Sighting> review(@AuthenticationPrincipal Caller caller, @PathVariable UUID id, @Valid @RequestBody ReviewRequest r) {
        if (r.status() == ReviewStatus.PENDING) throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid request: check \"status\"");
        Sighting reviewed = db.tenant(caller.tenantId(), q -> {
            Sighting before = visible(q, caller, id);
            Sighting after = sightings.review(q, id, r.status(), caller.username()).orElseThrow(() -> new ApiException(HttpStatus.CONFLICT,
                    "Already " + (before.status() == ReviewStatus.PENDING ? "reviewed" : name(before.status())) + " by someone else"));
            Audit.record(q, caller.tenantId(), caller.username(), "sighting_reviewed",
                    Map.of("id", id, "subject", after.subjectId(), "status", r.status()));
            return after;
        });
        bus.publishJson(Channels.site(caller.tenantId(), reviewed.siteId()), new SiteEvent.SightingChanged(reviewed));
        return Map.of("sighting", reviewed);
    }

    /** The sighting, if it is at a site this user may see. */
    private Sighting visible(JdbcClient q, Caller caller, UUID id) {
        return sightings.find(q, id).filter(s -> sites.find(q, caller, s.siteId()).isPresent())
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Unknown sighting"));
    }

    private static void recordView(JdbcClient q, Caller caller, UUID id, String picture) {
        Audit.record(q, caller.tenantId(), caller.username(), "sighting_viewed", Map.of("id", id, "picture", picture));
    }

    private static String name(ReviewStatus s) {
        return s.name().toLowerCase(Locale.ROOT);
    }

    private static ResponseEntity<byte[]> jpeg(byte[] bytes) {
        return ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG).body(bytes);
    }
}
