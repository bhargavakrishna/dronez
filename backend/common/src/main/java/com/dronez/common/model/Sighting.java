package com.dronez.common.model;

import java.util.UUID;

/** Someone on a watchlist may have been seen. A person decides. */
public record Sighting(
        UUID id,
        String siteId,
        String droneId,
        String subjectId,
        String list,
        double similarity,
        int samples,
        ReviewStatus status,
        long firstSeenAt,
        long lastSeenAt,
        LatLon position,
        Assessment assessment,
        String reviewedBy) {}
