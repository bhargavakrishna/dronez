package com.dronez.data.face;

/** Closest enrolled person, however weak the likeness. */
public record GalleryHit(String subjectId, String list, double similarity) {}
