package com.dronez.recognition;

import com.dronez.common.Geo;
import com.dronez.common.model.DeviceMessage;
import com.dronez.common.model.LatLon;

/** Where a point in the picture meets the ground, assuming flat ground at take-off height. An estimate. */
final class GroundPosition {
    /** Beyond this a small angle error moves the estimate by tens of metres, so give no position. */
    private static final double MAX_RANGE_M = 400;

    private GroundPosition() {}

    /** {@code u}, {@code v} are 0..1 from the top left. Null near the horizon, on the ground or too far away. */
    static LatLon of(DeviceMessage.Telemetry t, double u, double v, double aspect) {
        double tanH = Math.tan(Math.toRadians(t.hfovDeg() / 2));
        double right = (2 * u - 1) * tanH;
        double up = (1 - 2 * v) * tanH / aspect;
        double pitch = Math.toRadians(t.gimbal().pitchDeg());
        double forward = Math.cos(pitch) + up * Math.sin(pitch);
        double down = Math.sin(pitch) - up * Math.cos(pitch);
        if (down <= 0.02 || t.position().alt() <= 0) return null;
        double k = t.position().alt() / down;
        if (Math.hypot(forward, right) * k > MAX_RANGE_M) return null;
        double yaw = Math.toRadians(t.headingDeg() + t.gimbal().yawOffsetDeg());
        double north = (forward * Math.cos(yaw) - right * Math.sin(yaw)) * k;
        double east = (forward * Math.sin(yaw) + right * Math.cos(yaw)) * k;
        double lat = t.position().lat();
        double lon = t.position().lon() + Math.toDegrees(east / (Geo.EARTH_RADIUS_M * Math.cos(Math.toRadians(lat))));
        double wrapped = lon > 180 ? lon - 360 : lon < -180 ? lon + 360 : lon;
        return new LatLon(Math.clamp(lat + Math.toDegrees(north / Geo.EARTH_RADIUS_M), -90, 90), wrapped);
    }
}
