package com.dronez.common.model;

import jakarta.validation.constraints.*;

/** A box in the picture, 0..1 from the top left. */
public record BBox(
        @NotNull @DecimalMin("0") @DecimalMax("1") Double x,
        @NotNull @DecimalMin("0") @DecimalMax("1") Double y,
        @NotNull @DecimalMin("0") @DecimalMax("1") Double w,
        @NotNull @DecimalMin("0") @DecimalMax("1") Double h) {}
