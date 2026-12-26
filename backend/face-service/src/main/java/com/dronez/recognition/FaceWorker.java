package com.dronez.recognition;

import com.dronez.common.event.DroneRef;
import com.dronez.data.TenantDb;
import com.dronez.data.face.WatchlistRepository;
import com.dronez.face.FaceEngine;
import com.dronez.face.FaceModels;
import com.dronez.messaging.Bus;
import com.dronez.messaging.FaceBoard;
import com.dronez.server.Heartbeat;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Tags;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Future;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

/** Takes a fair share of the drones, keeps their leases, and lets go when workers join or drones leave. */
@Component
class FaceWorker implements SmartLifecycle {
    private static final Logger log = LoggerFactory.getLogger(FaceWorker.class);
    private static final long ROUND_MS = 1000;

    private final String id = UUID.randomUUID().toString();
    private final Map<DroneRef, DroneWatch> mine = new ConcurrentHashMap<>();
    private final FaceBoard board;
    private final Bus bus;
    private final FaceEngine engine;
    private final Processors processors;
    private final FaceProperties settings;
    private final TenantDb db;
    private final WatchlistRepository watchlists;
    private final SightingRecorder recorder;
    private final Heartbeat heartbeat;
    private volatile Future<?> rounds;

    FaceWorker(FaceBoard board, Bus bus, ObjectProvider<FaceEngine> engine, Processors processors, FaceProperties settings, TenantDb db,
               WatchlistRepository watchlists, SightingRecorder recorder, Heartbeat heartbeat, MeterRegistry metrics) {
        this.board = board;
        this.bus = bus;
        this.engine = engine.getIfAvailable();
        this.processors = processors;
        this.settings = settings;
        this.db = db;
        this.watchlists = watchlists;
        this.recorder = recorder;
        this.heartbeat = heartbeat;
        metrics.gaugeMapSize("dronez.faces.drones", Tags.empty(), mine);
    }

    @Override
    public void start() {
        if (engine == null) throw new IllegalStateException("The face service needs its models. Run: provision-cli install-models");
        rounds = heartbeat.every(ROUND_MS, this::round);
        log.info("Face worker {} started", id);
    }

    private synchronized void round() {
        if (!isRunning()) return;
        List.copyOf(mine.keySet()).stream().filter(d -> !board.renew(d, id)).forEach(this::drop);
        long workers = board.checkIn(id);
        List<DroneRef> drones = board.drones();
        Set<DroneRef> present = Set.copyOf(drones);
        List.copyOf(mine.keySet()).stream().filter(d -> !present.contains(d)).forEach(this::release);
        int share = (int) Math.min(settings.maxDrones(), Math.ceilDiv((long) drones.size(), workers));
        List.copyOf(mine.keySet()).stream().skip(share).forEach(this::release);
        for (DroneRef d : drones) {
            if (mine.size() >= share) break;
            if (!mine.containsKey(d) && board.take(d, id)) watch(d);
        }
    }

    private void watch(DroneRef d) {
        FacePipeline pipeline = new FacePipeline(d.droneId(), d.epoch(), engine, processors, settings,
                face -> db.tenant(d.tenantId(), q -> watchlists.closest(q, d.siteId(), FaceModels.EMBEDDING_MODEL, face)),
                match -> recorder.record(d, match));
        mine.put(d, new DroneWatch(d, pipeline, bus));
        log.info("Watching {}", d.key());
    }

    private void release(DroneRef d) {
        drop(d);
        board.release(d, id);
    }

    private void drop(DroneRef d) {
        DroneWatch watch = mine.remove(d);
        if (watch != null) watch.close();
        log.info("No longer watching {}", d.key());
    }

    /** Hands its drones over at once instead of letting the leases run out. */
    @Override
    public void stop() {
        rounds.cancel(false);
        rounds = null;
        synchronized (this) {
            List.copyOf(mine.keySet()).forEach(this::release);
            board.checkOut(id);
        }
    }

    @Override
    public boolean isRunning() {
        return rounds != null;
    }
}
