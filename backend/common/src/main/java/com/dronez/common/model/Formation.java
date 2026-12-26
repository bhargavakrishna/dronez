package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonProperty;

public enum Formation {
    @JsonProperty("v") V,
    @JsonProperty("grid") GRID,
    @JsonProperty("ring") RING,
    @JsonProperty("dispersion") DISPERSION
}
