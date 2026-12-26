package com.dronez.common.model;

import jakarta.validation.constraints.*;

public record LatLon(
        @NotNull @DecimalMin("-90") @DecimalMax("90") Double lat,
        @NotNull @DecimalMin("-180") @DecimalMax("180") Double lon) {}
