package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonProperty;

public enum OperatorRole {
    @JsonProperty("viewer") VIEWER,
    @JsonProperty("operator") OPERATOR,
    @JsonProperty("admin") ADMIN
}
