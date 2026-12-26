package com.dronez.data.face;

import com.dronez.common.model.LatLon;

/** Several camera samples agreed on one watchlist person. */
public record Match(GalleryHit hit, int samples, long firstAt, long lastAt, LatLon position, byte[] original, byte[] enhanced) {}
