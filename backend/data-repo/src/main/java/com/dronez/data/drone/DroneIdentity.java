package com.dronez.data.drone;

import com.dronez.common.event.DroneRef;

/** Which drone a key belongs to. Each connection gets a higher epoch: the newest wins. */
public record DroneIdentity(DroneRef ref, String keyHash, boolean faceRecognition) {}
