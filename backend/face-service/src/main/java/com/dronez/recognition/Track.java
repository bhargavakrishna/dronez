package com.dronez.recognition;

import com.dronez.common.model.BBox;
import com.dronez.common.model.Detection;
import com.dronez.common.model.FaceResult;
import com.dronez.common.model.FaceStatus;
import com.dronez.common.model.GeoPosition;
import com.dronez.common.model.LatLon;
import com.dronez.common.model.Observation;
import com.dronez.common.model.Severity;
import com.dronez.common.model.Sighting;
import com.dronez.common.model.TrackStatus;
import com.dronez.face.FaceBox;
import com.dronez.face.FaceEngine;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;

/**
 * One face followed from picture to picture.
 *
 * @param largestPx best view of this person so far
 * @param shownAt   when the result became available; analysis time must not eat into how long it is shown
 * @param inView    false once a later picture did not have this face: no box is drawn over the wrong spot
 */
record Track(int number, FaceBox box, float[] identity, long firstAt, long lastAt, List<Look> looks, LatLon position, BBox bbox,
             Verdict verdict, Sighting sighting, long recordedAt, double largestPx, long shownAt, boolean inView) {

    static final long EXPIRE_MS = 2500;
    /** Same person between two pictures: looks alike, or overlaps and is not clearly someone else. */
    private static final double SAME_FACE = 0.5;
    private static final double NOT_DIFFERENT = 0.25;

    /**
     * The track a face continues. Looks beat position, so two people crossing between pictures do not swap tracks
     * and have their evidence mixed.
     */
    static Optional<Track> continuedBy(List<Track> tracks, FaceBox box, float[] identity) {
        record Candidate(Track track, double likeness) {}
        return tracks.stream().map(t -> new Candidate(t, FaceEngine.cosine(t.identity, identity)))
                .filter(c -> c.likeness >= SAME_FACE || (c.likeness >= NOT_DIFFERENT && c.track.box.iou(box) > 0.3))
                .max(Comparator.comparingDouble(Candidate::likeness)).map(Candidate::track);
    }

    boolean isMatched() {
        return verdict != null && verdict.matched();
    }

    Track recorded(Sighting next, long at) {
        return new Track(number, box, identity, firstAt, lastAt, looks, position, bbox, verdict, next, at, largestPx, shownAt, inView);
    }

    /** Starts the evidence over: used when a match could not be stored. */
    Track forgotten() {
        return new Track(number, box, identity, firstAt, lastAt, List.of(), position, bbox, null, null, 0, largestPx, shownAt, inView);
    }

    Track shown(long now) {
        return new Track(number, box, identity, firstAt, lastAt, looks, position, bbox, verdict, sighting, recordedAt, largestPx, now, true);
    }

    Track outOfView() {
        return new Track(number, box, identity, firstAt, lastAt, looks, position, bbox, verdict, sighting, recordedAt, largestPx, shownAt, false);
    }

    Detection toDetection(String droneId, int epoch) {
        boolean matched = isMatched() && sighting != null;
        double score = Math.min(1, box.score());
        return new Detection(droneId + ":face-" + epoch + "-" + number, "face", "eo", matched ? Severity.CRITICAL : Severity.INFO, score,
                position == null ? null : new GeoPosition(position.lat(), position.lon(), 0.0),
                List.of(new Observation(droneId, score, inView ? bbox : null, null)), "single", List.of(droneId), TrackStatus.TRACKING,
                firstAt / 1000.0, lastAt / 1000.0, null, null, faceResult(droneId, matched));
    }

    private FaceResult faceResult(String droneId, boolean matched) {
        if (verdict == null) return null;
        double similarity = Math.clamp(verdict.hit().similarity(), 0.0, 1.0);
        return matched
                ? new FaceResult(FaceStatus.MATCH, verdict.hit().subjectId(), verdict.hit().list(), similarity, droneId, lastAt / 1000.0,
                        sighting.status(), sighting.id())
                : new FaceResult(FaceStatus.NO_MATCH, null, null, similarity, droneId, lastAt / 1000.0, null, null);
    }
}
