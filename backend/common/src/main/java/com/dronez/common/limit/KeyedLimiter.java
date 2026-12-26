package com.dronez.common.limit;

import java.util.concurrent.ConcurrentHashMap;

/** One bucket per key (an address, an account). Forgets everything rather than growing without limit. */
public final class KeyedLimiter {
    private static final int MAX_KEYS = 10_000;

    private final ConcurrentHashMap<String, TokenBucket> buckets = new ConcurrentHashMap<>();
    private final double capacity;
    private final double perSecond;

    public KeyedLimiter(double capacity, double perSecond) {
        this.capacity = capacity;
        this.perSecond = perSecond;
    }

    public TokenBucket bucket(String key) {
        if (buckets.size() > MAX_KEYS) buckets.clear();
        return buckets.computeIfAbsent(key, k -> new TokenBucket(capacity, perSecond));
    }

    public boolean tryRemove(String key) {
        return bucket(key).tryRemove();
    }
}
