package com.dronez.common.limit;

/** {@code capacity} at once, refilled continuously. Uses a monotonic clock, so changing the time cannot skew it. */
public final class TokenBucket {
    private final double capacity;
    private final double perSecond;
    private double tokens;
    private long last = System.nanoTime();

    public TokenBucket(double capacity, double perSecond) {
        this.capacity = capacity;
        this.perSecond = perSecond;
        this.tokens = capacity;
    }

    public boolean tryRemove() {
        return tryRemove(1);
    }

    public synchronized boolean tryRemove(double amount) {
        long now = System.nanoTime();
        tokens = Math.min(capacity, tokens + (now - last) / 1e9 * perSecond);
        last = now;
        if (tokens < amount) return false;
        tokens -= amount;
        return true;
    }

    public synchronized int remaining() {
        return (int) tokens;
    }
}
