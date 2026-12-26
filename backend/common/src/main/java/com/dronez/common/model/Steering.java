package com.dronez.common.model;

/** What operators set for a site. Stored, so every node and every later viewer sees the same. */
public record Steering(SwarmConstraints constraints, GeoPosition target) {

    public Steering {
        constraints = constraints == null ? SwarmConstraints.DEFAULT : constraints;
    }
}
