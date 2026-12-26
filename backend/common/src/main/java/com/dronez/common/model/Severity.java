package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonProperty;

/** Worst first: snapshots are sorted in this order. */
public enum Severity {
    @JsonProperty("critical") CRITICAL,
    @JsonProperty("warning") WARNING,
    @JsonProperty("info") INFO
}
