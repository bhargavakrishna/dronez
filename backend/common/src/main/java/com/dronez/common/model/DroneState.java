package com.dronez.common.model;

import java.util.List;

/**
 * The latest thing known about one drone. Published by its ingest node; stored once a second.
 *
 * @param epoch connection number: late messages from a replaced connection carry a lower one and are ignored
 * @param at    server clock, epoch ms: a drone's own clock is never trusted for freshness
 */
public record DroneState(String droneId, int epoch, long at, DroneTelemetry telemetry, List<Detection> detections) {

    /** No telemetry for this long = link lost. */
    public static final long LINK_TIMEOUT_MS = 3000;

    public boolean isOnline(long now) {
        return now - at < LINK_TIMEOUT_MS;
    }

    public boolean isOlderThan(DroneState other) {
        return epoch < other.epoch || (epoch == other.epoch && at < other.at);
    }
}
