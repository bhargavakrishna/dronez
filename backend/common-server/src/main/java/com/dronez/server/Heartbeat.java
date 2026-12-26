package com.dronez.server;

import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.stereotype.Component;

/** Repeats work on a virtual thread, so tasks may wait for the database without delaying each other. */
@Component
public class Heartbeat implements DisposableBean {
    private static final Logger log = LoggerFactory.getLogger(Heartbeat.class);

    private final ScheduledExecutorService clock = Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().daemon().name("heartbeat").factory());

    /** Cancel the result to stop. A round that is still busy when the next is due makes that one be skipped. */
    public Future<?> every(long millis, Runnable work) {
        var busy = new AtomicBoolean();
        return clock.scheduleAtFixedRate(() -> {
            if (!busy.compareAndSet(false, true)) return;
            Thread.startVirtualThread(() -> {
                try {
                    work.run();
                } catch (RuntimeException e) {
                    log.error("Repeated work failed", e);
                } finally {
                    busy.set(false);
                }
            });
        }, millis, millis, TimeUnit.MILLISECONDS);
    }

    @Override
    public void destroy() {
        clock.shutdownNow();
    }
}
