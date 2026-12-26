package com.dronez.common.model;

import jakarta.validation.constraints.*;

/** A point in the picture, 0..1 from the top left. */
public record ImagePoint(
        @NotNull @DecimalMin("0") @DecimalMax("1") Double x,
        @NotNull @DecimalMin("0") @DecimalMax("1") Double y) {}
