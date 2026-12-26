package com.dronez.common.model;

import jakarta.validation.constraints.*;

public record SwarmConstraints(
        @NotNull @DecimalMin("2") @DecimalMax("25") Double minSeparationM,
        @NotNull @DecimalMin("1") @DecimalMax("25") Double maxSpeedMps,
        @NotNull @DecimalMin("0") @DecimalMax("1") Double avoidance) {

    public static final SwarmConstraints DEFAULT = new SwarmConstraints(8.0, 8.0, 0.6);
}
