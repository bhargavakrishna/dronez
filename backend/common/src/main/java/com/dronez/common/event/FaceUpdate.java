package com.dronez.common.event;

import com.dronez.common.model.Detection;

import java.util.List;

/** The faces a worker sees now, sent back to the drone's ingest node. {@code epoch} guards against old workers. */
public record FaceUpdate(int epoch, List<Detection> detections) {}
