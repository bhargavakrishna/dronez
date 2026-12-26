package com.dronez.common.model;

import jakarta.validation.constraints.*;

/** WGS-84. {@code alt} is metres above the take-off point, never GPS height. */
public record GeoPosition(
        @NotNull @DecimalMin("-90") @DecimalMax("90") Double lat,
        @NotNull @DecimalMin("-180") @DecimalMax("180") Double lon,
        @NotNull @DecimalMin("-500") @DecimalMax("10000") Double alt) {

    public LatLon ground() {
        return new LatLon(lat, lon);
    }
}
