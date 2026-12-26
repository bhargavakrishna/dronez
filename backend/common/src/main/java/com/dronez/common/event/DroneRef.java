package com.dronez.common.event;

/** One drone's current connection. Written as {@code tenant/site/drone/epoch} in Redis. */
public record DroneRef(String tenantId, String siteId, String droneId, int epoch) {

    public String key() {
        return String.join("/", tenantId, siteId, droneId, Integer.toString(epoch));
    }

    public static DroneRef parse(String key) {
        String[] p = key.split("/");
        if (p.length != 4) throw new IllegalArgumentException("Not a drone reference");
        return new DroneRef(p[0], p[1], p[2], Integer.parseInt(p[3]));
    }
}
