package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.UUID;

/** Carries a watchlist reference, never a name or a picture. */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record FaceResult(
        FaceStatus status,
        String subjectId,
        String list,
        double similarity,
        String droneId,
        double seenS,
        ReviewStatus review,
        UUID sightingId) {

    public FaceResult withReview(ReviewStatus next) {
        return new FaceResult(status, subjectId, list, similarity, droneId, seenS, next, sightingId);
    }
}
