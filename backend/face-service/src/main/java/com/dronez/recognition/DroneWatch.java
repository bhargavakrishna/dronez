package com.dronez.recognition;

import com.dronez.common.event.DroneRef;
import com.dronez.common.event.FaceSample;
import com.dronez.common.event.FaceUpdate;
import com.dronez.messaging.Bus;
import com.dronez.messaging.Channels;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** One drone this worker looks after: takes its pictures, sends back the faces. */
class DroneWatch implements AutoCloseable {
    private static final Logger log = LoggerFactory.getLogger(DroneWatch.class);

    private final DroneRef drone;
    private final FacePipeline pipeline;
    private final Bus bus;
    private final AtomicBoolean busy = new AtomicBoolean();
    private final Bus.Subscription subscription;
    private volatile boolean closed;

    DroneWatch(DroneRef drone, FacePipeline pipeline, Bus bus) {
        this.drone = drone;
        this.pipeline = pipeline;
        this.bus = bus;
        this.subscription = bus.subscribe(Channels.samples(drone), this::offer);
    }

    /** Never waits: pictures arriving while one is being looked at are skipped, so results stay current. */
    private void offer(byte[] sample) {
        if (closed || !busy.compareAndSet(false, true)) return;
        Thread.startVirtualThread(() -> {
            try {
                FaceUpdate update = new FaceUpdate(drone.epoch(), pipeline.look(FaceSample.decode(sample)));
                if (!closed) bus.publishJson(Channels.faces(drone), update);
            } catch (RuntimeException e) {
                log.warn("Picture from {} skipped: {}", drone.key(), e.getMessage());
            } finally {
                busy.set(false);
            }
        });
    }

    @Override
    public void close() {
        closed = true;
        subscription.close();
    }
}
