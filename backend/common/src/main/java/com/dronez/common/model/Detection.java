package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

import java.util.List;
import java.util.Map;

/**
 * Something seen by a camera or sensor. {@code face} is only ever set by the face service: a drone's own
 * claim is dropped before validation matters.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record Detection(
        @NotNull @Pattern(regexp = "[\\w:.-]{1,64}") String id,
        @NotNull @Size(max = 48) @Pattern(regexp = Limits.SAFE_TEXT) String label,
        @NotNull @Size(max = 24) @Pattern(regexp = Limits.SAFE_TEXT) String sensor,
        @NotNull Severity severity,
        @NotNull @DecimalMin("0") @DecimalMax("1") Double confidence,
        @Valid GeoPosition position,
        @NotNull @Size(max = 32) List<@NotNull @Valid Observation> observers,
        @NotNull @Pattern(regexp = "single|swarm") String corroboration,
        @NotNull @Size(max = 32) List<@NotNull @Pattern(regexp = Limits.DRONE_ID) String> confirmedBy,
        @NotNull TrackStatus status,
        @NotNull @DecimalMin("0") @DecimalMax("1e12") Double firstSeenS,
        @NotNull @DecimalMin("0") @DecimalMax("1e12") Double lastSeenS,
        @Size(max = 12) Map<@NotNull @Size(max = 24) @Pattern(regexp = Limits.SAFE_TEXT) String, @NotNull Object> attributes,
        @Size(max = 32) List<@NotNull @Valid LatLon> track,
        FaceResult face) {

    @JsonIgnore
    @AssertTrue(message = "attributes must be numbers or short plain text")
    public boolean isAttributesSafe() {
        return attributes == null || attributes.values().stream().allMatch(Detection::safeAttribute);
    }

    private static boolean safeAttribute(Object v) {
        return v instanceof Number n ? Double.isFinite(n.doubleValue())
                : v instanceof String s && s.length() <= 64 && s.matches(Limits.SAFE_TEXT);
    }

    /** What an offline drone saw last is history: nobody is observing it now. */
    public Detection asLost() {
        return new Detection(id, label, sensor, severity, confidence, position, List.of(), corroboration, confirmedBy,
                TrackStatus.LOST, firstSeenS, lastSeenS, attributes, track, face);
    }

    public Detection withReview(ReviewStatus review) {
        Severity shown = review == ReviewStatus.REJECTED ? Severity.INFO : severity;
        return new Detection(id, label, sensor, shown, confidence, position, observers, corroboration, confirmedBy,
                status, firstSeenS, lastSeenS, attributes, track, face.withReview(review));
    }
}
