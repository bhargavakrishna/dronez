package com.dronez.gateway.rest;

import com.dronez.common.model.BBox;
import com.dronez.face.FaceBox;
import com.dronez.face.FaceEngine;
import com.dronez.face.FaceReader;
import com.dronez.face.Pictures;
import com.dronez.face.RgbImage;
import com.dronez.face.Tiles;
import com.dronez.gateway.security.ApiException;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/** Looks for chosen people in one picture of a video. Keeps nothing. */
@Component
class VideoFinder implements DisposableBean {
    private static final int MAX_FACES = 20;

    private final FaceEngine engine;
    private final double threshold;
    private final int minPixels;
    /** Heavy work: this program also serves the live consoles, so it gets a third of the processors at most. */
    private final ExecutorService pool = Executors.newFixedThreadPool(Math.max(2, Runtime.getRuntime().availableProcessors() / 3),
            Thread.ofPlatform().name("find-", 0).daemon().factory());
    /** Pictures held in memory at once, however many people are searching. */
    private final Semaphore turns = new Semaphore(4, true);

    VideoFinder(ObjectProvider<FaceEngine> engine, @Value("${dronez.faces.threshold}") double threshold,
                @Value("${dronez.faces.min-pixels}") int minPixels) {
        this.engine = engine.getIfAvailable();
        this.threshold = threshold;
        this.minPixels = minPixels;
    }

    /**
     * @param similarity to {@code subjectId}, or without a match to the closest of the wanted people
     * @param match      looks like {@code subjectId} in this one picture. One picture alone proves nothing.
     * @param subjectId  null without a match
     */
    record Face(BBox bbox, double similarity, boolean match, String subjectId) {}

    private record Pair(int face, String person, double score) {}

    List<Face> find(byte[] jpeg, Map<String, float[]> wanted) {
        if (engine == null) throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Face recognition is not installed on this server");
        takeTurn();
        try {
            RgbImage img = Pictures.decode(jpeg, FaceReader.MAX_SIDE, Pictures.FRAME_PIXELS);
            return compare(img, Tiles.detect(engine, img, minPixels, this::together), wanted);
        } catch (Pictures.UnreadableException e) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "That video picture could not be read");
        } finally {
            turns.release();
        }
    }

    /** Waiting pictures take memory too, so nobody waits for long. The console tries again. */
    private void takeTurn() {
        try {
            if (!turns.tryAcquire(10, TimeUnit.SECONDS)) throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Too many searches at once. Try again in a moment");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted", e);
        }
    }

    private List<Face> compare(RgbImage img, List<FaceBox> found, Map<String, float[]> wanted) {
        List<FaceBox> faces = found.stream().filter(f -> f.longestSide() >= minPixels)
                .sorted(Comparator.comparingDouble(FaceBox::area).reversed()).limit(MAX_FACES).toList();
        List<float[]> identities = together(faces.stream()
                .<Callable<float[]>>map(f -> () -> FaceReader.read(engine, img, f).identity()).toList());
        List<Pair> pairs = IntStream.range(0, faces.size()).boxed().flatMap(i -> wanted.entrySet().stream()
                        .map(w -> new Pair(i, w.getKey(), FaceEngine.cosine(identities.get(i), w.getValue()))))
                .sorted(Comparator.comparingDouble(Pair::score).reversed()).toList();
        Map<Integer, Pair> named = named(pairs, faces);
        return IntStream.range(0, faces.size()).mapToObj(i -> {
            Pair own = named.get(i);
            double score = own != null ? own.score() : pairs.stream().filter(p -> p.face() == i).mapToDouble(Pair::score).max().orElse(0);
            return new Face(share(faces.get(i), img), Math.clamp(score, 0, 1), own != null, own == null ? null : own.person());
        }).toList();
    }

    /** Best likeness first: a person is in a picture once, and a face belongs to one person. */
    private Map<Integer, Pair> named(List<Pair> pairs, List<FaceBox> faces) {
        Map<Integer, Pair> named = new HashMap<>();
        for (Pair p : pairs) {
            boolean alike = p.score() >= Tiles.matchThreshold(threshold, faces.get(p.face()).longestSide());
            boolean free = !named.containsKey(p.face()) && named.values().stream().noneMatch(n -> n.person().equals(p.person()));
            if (alike && free) named.put(p.face(), p);
        }
        return named;
    }

    private static BBox share(FaceBox b, RgbImage img) {
        double x = Math.clamp(b.x() / img.width(), 0, 1);
        double y = Math.clamp(b.y() / img.height(), 0, 1);
        return new BBox(x, y, Math.clamp((b.x() + b.w()) / img.width(), 0, 1) - x, Math.clamp((b.y() + b.h()) / img.height(), 0, 1) - y);
    }

    private <T> List<T> together(List<Callable<T>> work) {
        try {
            return pool.invokeAll(work).stream().map(VideoFinder::result).toList();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted", e);
        }
    }

    private static <T> T result(Future<T> f) {
        try {
            return f.get();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted", e);
        } catch (ExecutionException e) {
            throw e.getCause() instanceof RuntimeException r ? r : new IllegalStateException(e.getCause());
        }
    }

    /** The face models are native code: closing them while in use would crash the program. */
    @Override
    public void destroy() throws InterruptedException {
        pool.shutdownNow();
        pool.awaitTermination(10, TimeUnit.SECONDS);
    }
}
