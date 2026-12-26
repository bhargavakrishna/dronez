package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonProperty;

public enum ReviewStatus {
    @JsonProperty("pending") PENDING,
    @JsonProperty("confirmed") CONFIRMED,
    @JsonProperty("rejected") REJECTED
}
