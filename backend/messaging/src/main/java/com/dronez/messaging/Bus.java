package com.dronez.messaging;

import com.dronez.common.Json;
import io.lettuce.core.api.StatefulRedisConnection;
import io.lettuce.core.pubsub.RedisPubSubAdapter;
import io.lettuce.core.pubsub.StatefulRedisPubSubConnection;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArraySet;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Consumer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Moves live data between nodes. The node a drone is connected to publishes; whichever nodes need it receive.
 * Delivery is best effort: the next state follows in under a second, and drones confirm commands themselves.
 *
 * <p>Handlers run in order on the Redis thread and must not block.
 */
public class Bus {
    private static final Logger log = LoggerFactory.getLogger(Bus.class);

    private final StatefulRedisConnection<String, byte[]> publisher;
    private final StatefulRedisPubSubConnection<String, byte[]> subscriber;
    private final Map<String, Set<Handler>> handlers = new ConcurrentHashMap<>();
    /** Channels Redis has confirmed. Confirmed a second time = we were cut off in between. */
    private final Set<String> confirmed = ConcurrentHashMap.newKeySet();
    /** Not synchronized: that would hold up a processor thread while waiting for Redis. */
    private final ReentrantLock lock = new ReentrantLock();

    Bus(StatefulRedisConnection<String, byte[]> publisher, StatefulRedisPubSubConnection<String, byte[]> subscriber) {
        this.publisher = publisher;
        this.subscriber = subscriber;
        subscriber.addListener(new RedisPubSubAdapter<>() {
            @Override
            public void message(String channel, byte[] payload) {
                handlers.getOrDefault(channel, Set.of()).forEach(h -> deliver(h, channel, payload));
            }

            @Override
            public void subscribed(String channel, long count) {
                Set<Handler> all = handlers.get(channel);
                if (all == null) Thread.startVirtualThread(() -> dropUnused(channel));
                else if (!confirmed.add(channel)) all.forEach(h -> Thread.startVirtualThread(h.resumed()));
            }
        });
    }

    @FunctionalInterface
    public interface Subscription extends AutoCloseable {
        @Override
        void close();
    }

    public void publish(String channel, byte[] payload) {
        publisher.async().publish(channel, payload).exceptionally(e -> {
            log.warn("Bus publish failed: {}", e.getMessage());
            return 0L;
        });
    }

    /** As JSON. */
    public void publishJson(String channel, Object message) {
        publish(channel, Json.bytes(message));
    }

    /** Compared by identity, so the same consumer can be subscribed twice and leave once. */
    private static final class Handler {
        private final Consumer<byte[]> consumer;
        private final Runnable resumed;

        Handler(Consumer<byte[]> consumer, Runnable resumed) {
            this.consumer = consumer;
            this.resumed = resumed;
        }

        Runnable resumed() {
            return resumed;
        }
    }

    public Subscription subscribe(String channel, Consumer<byte[]> handler) {
        return subscribe(channel, handler, () -> { });
    }

    /**
     * Returns once Redis has confirmed: nothing published afterwards is missed, unless the connection drops.
     *
     * @param resumed runs on its own thread once a dropped connection is back, to catch up on what was missed
     */
    public Subscription subscribe(String channel, Consumer<byte[]> handler, Runnable resumed) {
        Handler own = new Handler(handler, resumed);
        lock.lock();
        try {
            Set<Handler> all = handlers.computeIfAbsent(channel, c -> new CopyOnWriteArraySet<>());
            all.add(own);
            if (all.size() == 1) subscriber.sync().subscribe(channel);
        } catch (RuntimeException e) {
            leave(channel, own);
            throw e;
        } finally {
            lock.unlock();
        }
        return () -> leave(channel, own);
    }

    private void leave(String channel, Handler handler) {
        lock.lock();
        try {
            Set<Handler> all = handlers.get(channel);
            if (all == null || !all.remove(handler) || !all.isEmpty()) return;
            handlers.remove(channel);
            confirmed.remove(channel);
            unsubscribe(channel);
        } finally {
            lock.unlock();
        }
    }

    /** Lettuce subscribes again to all it knew after an outage, including channels that were left meanwhile. */
    private void dropUnused(String channel) {
        lock.lock();
        try {
            if (!handlers.containsKey(channel)) unsubscribe(channel);
        } finally {
            lock.unlock();
        }
    }

    /** Fails while Redis is away. {@link #dropUnused} then does it later. */
    private void unsubscribe(String channel) {
        if (subscriber.isOpen()) subscriber.async().unsubscribe(channel);
    }

    private static void deliver(Handler handler, String channel, byte[] payload) {
        try {
            handler.consumer.accept(payload);
        } catch (RuntimeException e) {
            log.error("Bus handler failed on {}", channel, e);
        }
    }
}
