package com.dronez.common.model;

import jakarta.validation.constraints.*;

/** Camera pointing: pitch is degrees below the horizon, yaw is relative to the drone's heading. */
public record Gimbal(
        @NotNull @DecimalMin("10") @DecimalMax("90") Double pitchDeg,
        @NotNull @DecimalMin("-180") @DecimalMax("180") Double yawOffsetDeg) {

    public static final Gimbal STRAIGHT_DOWN = new Gimbal(90.0, 0.0);
}
