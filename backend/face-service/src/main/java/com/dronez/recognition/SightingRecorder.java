package com.dronez.recognition;

import com.dronez.common.event.DroneRef;
import com.dronez.common.event.SiteEvent;
import com.dronez.common.model.Sighting;
import com.dronez.data.face.Match;
import com.dronez.data.face.SightingRepository;
import com.dronez.messaging.Bus;
import com.dronez.messaging.Channels;
import java.io.IOException;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/** Stores a match, alerts the operators, and only then asks for a picture check. */
@Component
class SightingRecorder {
    private static final Logger log = LoggerFactory.getLogger(SightingRecorder.class);

    private final SightingRepository sightings;
    private final Bus bus;
    private final PictureAssessor assessor;

    SightingRecorder(SightingRepository sightings, Bus bus, PictureAssessor assessor) {
        this.sightings = sightings;
        this.bus = bus;
        this.assessor = assessor;
    }

    Sighting record(DroneRef drone, Match match) {
        SightingRepository.Recorded r = sightings.record(drone, match);
        publish(drone.tenantId(), r.sighting());
        if (r.created()) {
            log.info("Watchlist match needs review: tenant={} site={} sighting={}", drone.tenantId(), drone.siteId(), r.sighting().id());
            // A slow or failing AI provider never delays an alert.
            if (assessor.enabled()) Thread.startVirtualThread(() -> assess(drone.tenantId(), r.sighting().id(), match.enhanced()));
        }
        return r.sighting();
    }

    private void assess(String tenantId, UUID id, byte[] picture) {
        try {
            if (!sightings.allowsAssessment(tenantId)) return;
            sightings.saveAssessment(tenantId, id, assessor.assess(picture)).ifPresent(s -> publish(tenantId, s));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (IOException | RuntimeException e) {
            log.warn("Picture check failed: {}", e.getMessage());
        }
    }

    private void publish(String tenantId, Sighting s) {
        bus.publishJson(Channels.site(tenantId, s.siteId()), new SiteEvent.SightingChanged(s));
    }
}
