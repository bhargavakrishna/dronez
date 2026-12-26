package com.dronez.messaging;

import com.dronez.common.Tokens;
import com.dronez.common.limit.KeyedLimiter;
import io.lettuce.core.RedisException;
import io.lettuce.core.ScriptOutputType;
import io.lettuce.core.api.StatefulRedisConnection;
import java.nio.charset.StandardCharsets;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * A token bucket every node shares, so adding nodes does not give an attacker more password guesses. While Redis
 * is away each node limits on its own.
 */
public class SharedLimiter {
    private static final Logger log = LoggerFactory.getLogger(SharedLimiter.class);
    /** Uses Redis's own clock: nodes' clocks can differ. */
    private static final String TAKE = """
            local t = redis.call('time')
            local now = t[1] + t[2] / 1000000
            local b = redis.call('hmget', KEYS[1], 'n', 't')
            local n = math.min(tonumber(ARGV[1]), (tonumber(b[1]) or tonumber(ARGV[1])) + (now - (tonumber(b[2]) or now)) * tonumber(ARGV[2]))
            local ok = 0
            if n >= 1 then n = n - 1; ok = 1 end
            redis.call('hset', KEYS[1], 'n', tostring(n), 't', tostring(now))
            redis.call('expire', KEYS[1], math.ceil(tonumber(ARGV[1]) / tonumber(ARGV[2])) + 1)
            return ok""";

    private final StatefulRedisConnection<String, byte[]> redis;
    private final String name;
    private final double capacity;
    private final double perSecond;
    private final KeyedLimiter fallback;

    SharedLimiter(StatefulRedisConnection<String, byte[]> redis, String name, double capacity, double perSecond) {
        this.redis = redis;
        this.name = name;
        this.capacity = capacity;
        this.perSecond = perSecond;
        this.fallback = new KeyedLimiter(capacity, perSecond);
    }

    public boolean tryRemove(String key) {
        try {
            // Hashed: keys hold account names and addresses.
            Long ok = redis.sync().eval(TAKE, ScriptOutputType.INTEGER, new String[] {"limit:" + name + ":" + Tokens.hash(key)},
                    bytes(capacity), bytes(perSecond));
            return ok != null && ok == 1;
        } catch (RedisException e) {
            log.warn("Shared limiter unavailable, limiting on this node only: {}", e.getMessage());
            return fallback.tryRemove(key);
        }
    }

    private static byte[] bytes(double v) {
        return Double.toString(v).getBytes(StandardCharsets.UTF_8);
    }

    public static class Factory {
        private final StatefulRedisConnection<String, byte[]> redis;

        Factory(StatefulRedisConnection<String, byte[]> redis) {
            this.redis = redis;
        }

        public SharedLimiter create(String name, double capacity, double perSecond) {
            return new SharedLimiter(redis, name, capacity, perSecond);
        }
    }
}
