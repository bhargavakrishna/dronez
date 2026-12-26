package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonProperty;

public enum DroneRole {
    @JsonProperty("active") ACTIVE,
    @JsonProperty("reserve") RESERVE,
    @JsonProperty("returning") RETURNING
}
