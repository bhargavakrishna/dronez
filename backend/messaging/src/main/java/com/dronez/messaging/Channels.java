package com.dronez.messaging;

import com.dronez.common.event.DroneRef;

/** Channel names always start with the tenant, so no channel is shared between organisations. */
public final class Channels {
    private Channels() {}

    /** Everything that happens at a site: positions, sightings, settings, confirmations. */
    public static String site(String tenantId, String siteId) {
        return tenantId + "/site/" + siteId;
    }

    /** Camera pictures for people watching. */
    public static String frames(String tenantId, String droneId) {
        return tenantId + "/frames/" + droneId;
    }

    /** Commands to a drone. */
    public static String downlink(String tenantId, String droneId) {
        return tenantId + "/downlink/" + droneId;
    }

    /** Sampled pictures for the face worker that has this drone. */
    public static String samples(DroneRef d) {
        return d.tenantId() + "/samples/" + d.droneId();
    }

    /** What the face worker sees, back to the drone's ingest node. */
    public static String faces(DroneRef d) {
        return d.tenantId() + "/faces/" + d.droneId();
    }
}
