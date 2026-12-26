package com.dronez.recognition;

import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.context.annotation.DependsOn;
import org.springframework.stereotype.Component;

/**
 * All heavy picture work of this worker, on as many threads as there are processors. Work given here must not wait
 * for other work given here.
 */
@Component
@DependsOn("faceEngine") // so that this stops first
class Processors implements DisposableBean {
    private static final Logger log = LoggerFactory.getLogger(Processors.class);
    private final ExecutorService pool;

    Processors(FaceProperties properties) {
        int size = properties.parallelism() > 0 ? properties.parallelism() : Runtime.getRuntime().availableProcessors();
        pool = Executors.newFixedThreadPool(size, Thread.ofPlatform().name("faces-", 0).daemon().factory());
    }

    /** Runs everything at the same time and returns the results in order. */
    <T> List<T> all(List<Callable<T>> work) {
        try {
            return pool.invokeAll(work).stream().map(Processors::result).toList();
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

    @Override
    public void destroy() {
        pool.shutdownNow();
        try {
            // The face models are native code: closing them while in use would crash the program.
            if (!pool.awaitTermination(10, TimeUnit.SECONDS)) log.warn("Face work did not stop in time");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
