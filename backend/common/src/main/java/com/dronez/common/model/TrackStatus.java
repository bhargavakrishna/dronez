package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonProperty;

public enum TrackStatus {
    @JsonProperty("tracking") TRACKING,
    @JsonProperty("lost") LOST
}
