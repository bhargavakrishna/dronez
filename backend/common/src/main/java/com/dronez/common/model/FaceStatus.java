package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonProperty;

public enum FaceStatus {
    @JsonProperty("match") MATCH,
    @JsonProperty("no_match") NO_MATCH
}
