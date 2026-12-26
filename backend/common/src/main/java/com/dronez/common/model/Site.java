package com.dronez.common.model;

public record Site(
        String id,
        String name,
        String description,
        Mission mission,
        LatLon location,
        int activeDrones,
        int reserveDrones,
        int liveDetections,
        int healthScore) {

    public record Mission(String kind, String label) {}
}
