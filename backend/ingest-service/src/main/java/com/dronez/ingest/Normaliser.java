package com.dronez.ingest;

import com.dronez.common.model.Detection;
import com.dronez.common.model.DeviceMessage;
import com.dronez.common.model.DroneTelemetry;
import com.dronez.common.model.Observation;
import java.util.List;

/** Turns what a drone says into what consoles are told. */
final class Normaliser {
    private static final int MAX_ID = 64;

    private Normaliser() {}

    /** The id comes from the device key, never from the message. */
    static DroneTelemetry telemetry(String droneId, DeviceMessage.Telemetry t, boolean cameraLive) {
        double heading = ((t.headingDeg() % 360) + 360) % 360;
        return new DroneTelemetry(droneId, t.role(), t.position(), t.speedMps(), heading, t.battery(), t.gpsErrorM(),
                t.motorHealth() == null ? 1 : t.motorHealth(), t.intent(), t.gimbal(), null, new DroneTelemetry.Camera(cameraLive),
                t.motorHealth() == null ? List.of("motorHealth") : null);
    }

    /**
     * A drone may only speak for itself: ids get its prefix, it is the only observer, and any face result is
     * dropped. Times move from the drone's clock to the server's.
     */
    static List<Detection> detections(String droneId, DeviceMessage.Detections reported, double serverTimeS) {
        double offset = serverTimeS - reported.timeS();
        return reported.detections().stream().map(d -> {
            String id = droneId + ":" + d.id();
            List<Observation> observers = d.observers().stream().limit(1)
                    .map(o -> new Observation(droneId, o.confidence(), o.bbox(), o.trail())).toList();
            return new Detection(id.substring(0, Math.min(MAX_ID, id.length())), d.label(), d.sensor(), d.severity(), d.confidence(),
                    d.position(), observers, "single", List.of(droneId), d.status(), Math.max(0, d.firstSeenS() + offset),
                    Math.max(0, d.lastSeenS() + offset), d.attributes(), d.track(), null);
        }).toList();
    }
}
