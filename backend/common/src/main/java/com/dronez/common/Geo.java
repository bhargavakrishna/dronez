package com.dronez.common;

import com.dronez.common.model.LatLon;

public final class Geo {
    public static final double EARTH_RADIUS_M = 6_378_137;

    private Geo() {}

    public static double distanceM(LatLon a, LatLon b) {
        double x = Math.toRadians(b.lon() - a.lon()) * Math.cos(Math.toRadians((a.lat() + b.lat()) / 2));
        return Math.hypot(x, Math.toRadians(b.lat() - a.lat())) * EARTH_RADIUS_M;
    }
}
