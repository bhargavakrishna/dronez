package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonProperty;

public enum AlertKind {
    @JsonProperty("low_battery") LOW_BATTERY,
    @JsonProperty("gps_drift") GPS_DRIFT,
    @JsonProperty("motor_degradation") MOTOR_DEGRADATION,
    @JsonProperty("link_loss") LINK_LOSS
}
