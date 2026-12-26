package com.dronez.recognition;

import com.dronez.common.event.FaceSample;
import com.dronez.common.model.BBox;
import com.dronez.common.model.DeviceMessage;
import com.dronez.common.model.Detection;
import com.dronez.common.model.Sighting;
import com.dronez.data.face.GalleryHit;
import com.dronez.data.face.Match;
import com.dronez.face.FaceBox;
import com.dronez.face.FaceCrops;
import com.dronez.face.FaceEngine;
import com.dronez.face.FaceReader;
import com.dronez.face.Pictures;
import com.dronez.face.RgbImage;
import com.dronez.face.Tiles;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.Callable;
import java.util.function.Function;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Sample, enhance, match for one drone connection. Unmatched faces live only in memory, for seconds. Not for use by
 * several threads at once: the caller gives it one picture at a time.
 */
class FacePipeline {
    private static final Logger log = LoggerFactory.getLogger(FacePipeline.class);
    private static final int MAX_FACES = 8;
    /** A person who stays in view refreshes their sighting this often. */
    private static final long REFRESH_MS = 10_000;

    private final String droneId;
    private final int epoch;
    private final FaceEngine engine;
    private final Processors processors;
    private final FaceProperties settings;
    private final Function<float[], Optional<GalleryHit>> gallery;
    private final Function<Match, Sighting> recorder;
    private List<Track> tracks = List.of();
    private int nextNumber = 1;

    /**
     * @param gallery  closest person on the watchlists this site may use
     * @param recorder stores a match and tells the operators
     */
    FacePipeline(String droneId, int epoch, FaceEngine engine, Processors processors, FaceProperties settings,
                 Function<float[], Optional<GalleryHit>> gallery, Function<Match, Sighting> recorder) {
        this.droneId = droneId;
        this.epoch = epoch;
        this.engine = engine;
        this.processors = processors;
        this.settings = settings;
        this.gallery = gallery;
        this.recorder = recorder;
    }

    /** Looks at one picture and returns every face that should be shown now. */
    List<Detection> look(FaceSample sample) {
        long at = System.currentTimeMillis();
        RgbImage img = processors.all(List.<Callable<RgbImage>>of(() -> Pictures.decode(sample.jpeg(), FaceReader.MAX_SIDE, Pictures.FRAME_PIXELS))).getFirst();
        List<FaceBox> faces = Tiles.detect(engine, img, settings.minPixels(), processors::all).stream()
                .filter(f -> f.longestSide() >= settings.minPixels())
                // Largest first: they are the ones that can be recognised.
                .sorted(Comparator.comparingDouble(FaceBox::area).reversed()).limit(MAX_FACES).toList();
        List<FaceReader> found = processors.all(faces.stream().<Callable<FaceReader>>map(f -> () -> FaceReader.read(engine, img, f)).toList());
        List<Track> live = new ArrayList<>(tracks.stream().filter(t -> at - t.shownAt() < Track.EXPIRE_MS).toList());
        List<Track> updated = new ArrayList<>();
        for (FaceReader f : found) {
            Optional<Track> previous = Track.continuedBy(live, f.box(), f.raw());
            // One face per track per picture.
            previous.ifPresent(live::remove);
            updated.add(record(extend(previous.orElse(null), f, img, sample.telemetry(), at)));
        }
        long now = System.currentTimeMillis();
        List<Track> all = new ArrayList<>(updated.stream().map(t -> t.shown(now)).toList());
        live.forEach(t -> all.add(t.outOfView()));
        tracks = List.copyOf(all);
        return detections(now);
    }

    List<Detection> detections(long now) {
        return tracks.stream().filter(t -> now - t.shownAt() < Track.EXPIRE_MS).map(t -> t.toDetection(droneId, epoch)).toList();
    }

    private Track extend(Track previous, FaceReader f, RgbImage img, DeviceMessage.Telemetry t, long at) {
        FaceBox box = f.box();
        BBox bbox = normalise(box, img);
        List<Look> looks = Look.add(previous == null ? List.of() : previous.looks(),
                new Look(Look.rate(box), gallery.apply(f.identity()).orElse(null), f.crops()));
        double largest = Math.max(previous == null ? 0 : previous.largestPx(), box.longestSide());
        Verdict verdict = Verdict.of(looks, Tiles.matchThreshold(settings.threshold(), largest)).orElse(null);
        return new Track(previous == null ? nextNumber++ : previous.number(), box, f.raw(), previous == null ? at : previous.firstAt(), at, looks,
                GroundPosition.of(t, bbox.x() + bbox.w() / 2, bbox.y() + bbox.h(), (double) img.width() / img.height()), bbox, verdict,
                previous == null ? null : previous.sighting(), previous == null ? 0 : previous.recordedAt(), largest, at, true);
    }

    private Track record(Track t) {
        if (!t.isMatched()) return t.recorded(null, 0);
        Verdict v = t.verdict();
        boolean same = t.sighting() != null && t.sighting().subjectId().equals(v.hit().subjectId());
        if (same && t.lastAt() - t.recordedAt() < REFRESH_MS) return t;
        try {
            FaceCrops best = v.best().crops();
            return t.recorded(recorder.apply(new Match(v.hit(), v.agreeing().size(), t.firstAt(), t.lastAt(), t.position(),
                    best.original(), best.enhanced())), t.lastAt());
        } catch (RuntimeException e) {
            // One face failing (its subject was just deleted, say) must not lose the others.
            log.warn("Match not stored for {}: {}", droneId, e.getMessage());
            return t.forgotten();
        }
    }

    private static BBox normalise(FaceBox b, RgbImage img) {
        double x = Math.clamp(b.x() / img.width(), 0, 1);
        double y = Math.clamp(b.y() / img.height(), 0, 1);
        return new BBox(x, y, Math.clamp((b.x() + b.w()) / img.width(), 0, 1) - x, Math.clamp((b.y() + b.h()) / img.height(), 0, 1) - y);
    }
}
