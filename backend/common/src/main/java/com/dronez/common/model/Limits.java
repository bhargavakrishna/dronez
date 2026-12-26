package com.dronez.common.model;

/** Operating limits shared with the console and the drones (packages/contract/src/limits.ts). */
public final class Limits {
    public static final String ID = "[a-z0-9-]{2,40}";
    public static final String DRONE_ID = "[A-Z]{1,4}-\\d{1,4}";
    public static final String SUBJECT_ID = "[\\w.-]{1,32}";
    /** Printable text only: no markup, no control characters. */
    public static final String SAFE_TEXT = "[\\p{L}\\p{N} _.,:;()#%/+-]+";
    public static final int MAX_FRAME_BYTES = 1024 * 1024;
    public static final int MAX_TELEMETRY_HZ = 10;
    public static final int MAX_SNAPSHOT_DETECTIONS = 200;

    private Limits() {}
}
