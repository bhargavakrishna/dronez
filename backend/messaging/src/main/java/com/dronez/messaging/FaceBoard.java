package com.dronez.messaging;

import com.dronez.common.event.DroneRef;
import io.lettuce.core.ScriptOutputType;
import io.lettuce.core.SetArgs;
import io.lettuce.core.api.StatefulRedisConnection;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * Shares drones out between face workers. Ingest nodes list the drones that need a worker; each worker takes some
 * with a short lease. A worker that dies stops renewing, and another takes its drones a few seconds later.
 */
public class FaceBoard {
    public static final long LEASE_MS = 5000;
    /** Longer than the ingest heartbeat, so one missed beat does not drop a drone. */
    private static final long LISTED_MS = 10_000;
    private static final String DRONES = "faces:drones";
    private static final String WORKERS = "faces:workers";
    /** All timing uses Redis's clock: nodes' clocks can differ. */
    private static final String NOW = "local t = redis.call('time') local now = t[1] * 1000 + math.floor(t[2] / 1000) ";
    private static final String LIST = NOW + "return redis.call('zadd', KEYS[1], now, ARGV[1])";
    private static final String LISTED = NOW + "redis.call('zremrangebyscore', KEYS[1], '-inf', now - ARGV[1]) return redis.call('zrange', KEYS[1], 0, -1)";
    private static final String CHECK_IN = NOW + "redis.call('zadd', KEYS[1], now, ARGV[1]) "
            + "redis.call('zremrangebyscore', KEYS[1], '-inf', now - ARGV[2]) return redis.call('zcard', KEYS[1])";
    private static final String RENEW = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";
    private static final String RELEASE = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

    private final StatefulRedisConnection<String, byte[]> redis;

    FaceBoard(StatefulRedisConnection<String, byte[]> redis) {
        this.redis = redis;
    }

    /** Called by the ingest node on every heartbeat while the drone is connected. */
    public void list(DroneRef drone) {
        redis.async().eval(LIST, ScriptOutputType.INTEGER, new String[] {DRONES}, bytes(drone.key()));
    }

    public void unlist(DroneRef drone) {
        redis.async().zrem(DRONES, bytes(drone.key()));
    }

    public List<DroneRef> drones() {
        List<byte[]> listed = redis.sync().eval(LISTED, ScriptOutputType.MULTI, new String[] {DRONES}, number(LISTED_MS));
        return listed.stream()
                .map(b -> DroneRef.parse(new String(b, StandardCharsets.UTF_8))).toList();
    }

    /** Says "I am here" and returns how many workers are. */
    public long checkIn(String workerId) {
        Long workers = redis.sync().eval(CHECK_IN, ScriptOutputType.INTEGER, new String[] {WORKERS}, bytes(workerId), number(LEASE_MS));
        return Math.max(1, workers);
    }

    public void checkOut(String workerId) {
        redis.sync().zrem(WORKERS, bytes(workerId));
    }

    public boolean take(DroneRef drone, String workerId) {
        return "OK".equals(redis.sync().set(lease(drone), bytes(workerId), SetArgs.Builder.nx().px(LEASE_MS)));
    }

    /** false = the lease ran out and another worker may have it. */
    public boolean renew(DroneRef drone, String workerId) {
        return eval(RENEW, drone, bytes(workerId), number(LEASE_MS));
    }

    public void release(DroneRef drone, String workerId) {
        eval(RELEASE, drone, bytes(workerId));
    }

    private boolean eval(String script, DroneRef drone, byte[]... args) {
        Long result = redis.sync().eval(script, ScriptOutputType.INTEGER, new String[] {lease(drone)}, args);
        return result != null && result == 1;
    }

    private static String lease(DroneRef drone) {
        return "faces:lease:" + drone.key();
    }

    private static byte[] bytes(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] number(long n) {
        return bytes(Long.toString(n));
    }
}
