package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.List;

/** One drone as the console shows it. Optional parts are left out, never sent as null. */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record DroneTelemetry(
        String id,
        DroneRole role,
        GeoPosition position,
        double speedMps,
        double headingDeg,
        double battery,
        double gpsErrorM,
        double motorHealth,
        List<GeoPosition> intent,
        Gimbal gimbal,
        Link link,
        Camera camera,
        List<String> unreported) {

    public record Link(boolean online, long lastSeenAt) {}

    public record Camera(boolean live) {}

    public boolean reportsMotorHealth() {
        return unreported == null || !unreported.contains("motorHealth");
    }

    /** Adds whether the drone is in contact. One that is not has no current speed, plan or picture. */
    public DroneTelemetry withLink(boolean online, long lastSeenAt) {
        return new DroneTelemetry(id, role, position, online ? speedMps : 0, headingDeg, battery, gpsErrorM, motorHealth,
                online ? intent : List.of(), gimbal, new Link(online, lastSeenAt),
                new Camera(online && camera != null && camera.live()), unreported);
    }
}
