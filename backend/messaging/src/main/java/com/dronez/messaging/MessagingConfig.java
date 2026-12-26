package com.dronez.messaging;

import io.lettuce.core.ClientOptions;
import io.lettuce.core.RedisClient;
import io.lettuce.core.RedisURI;
import io.lettuce.core.SocketOptions;
import io.lettuce.core.api.StatefulRedisConnection;
import io.lettuce.core.codec.ByteArrayCodec;
import io.lettuce.core.codec.RedisCodec;
import io.lettuce.core.codec.StringCodec;
import io.lettuce.core.pubsub.StatefulRedisPubSubConnection;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class MessagingConfig {
    private static final Logger log = LoggerFactory.getLogger(MessagingConfig.class);
    private static final RedisCodec<String, byte[]> CODEC = RedisCodec.of(StringCodec.UTF8, ByteArrayCodec.INSTANCE);
    /** Notices within half a minute when a firewall or a lost machine has silently ended a quiet connection. */
    private static final SocketOptions.KeepAliveOptions KEEP_ALIVE = SocketOptions.KeepAliveOptions.builder().enable()
            .idle(Duration.ofSeconds(10)).interval(Duration.ofSeconds(5)).count(3).build();
    /** A drone counts as lost after 3 s without news, so the machines' clocks have to agree better than that. */
    private static final long MAX_CLOCK_DIFFERENCE_MS = 1000;

    @Bean(destroyMethod = "shutdown")
    RedisClient redisClient(@Value("${dronez.redis-url}") String url) {
        RedisURI uri = RedisURI.create(url);
        uri.setTimeout(Duration.ofSeconds(3));
        RedisClient client = RedisClient.create(uri);
        // While Redis is away live data is dropped, not queued: old positions are worth nothing.
        client.setOptions(ClientOptions.builder().disconnectedBehavior(ClientOptions.DisconnectedBehavior.REJECT_COMMANDS)
                .socketOptions(SocketOptions.builder().keepAlive(KEEP_ALIVE).build()).build());
        return client;
    }

    @Bean(destroyMethod = "close")
    StatefulRedisConnection<String, byte[]> redisConnection(RedisClient client) {
        return client.connect(CODEC);
    }

    /** Re-subscribes by itself after a reconnect. */
    @Bean(destroyMethod = "close")
    StatefulRedisPubSubConnection<String, byte[]> redisSubscriber(RedisClient client) {
        return client.connectPubSub(CODEC);
    }

    @Bean
    Bus bus(StatefulRedisConnection<String, byte[]> redisConnection, StatefulRedisPubSubConnection<String, byte[]> redisSubscriber) {
        return new Bus(redisConnection, redisSubscriber);
    }

    @Bean
    FaceBoard faceBoard(StatefulRedisConnection<String, byte[]> redisConnection) {
        return new FaceBoard(redisConnection);
    }

    @Bean
    SharedLimiter.Factory sharedLimiters(StatefulRedisConnection<String, byte[]> redisConnection) {
        return new SharedLimiter.Factory(redisConnection);
    }

    @Bean
    HealthIndicator busHealthIndicator(StatefulRedisConnection<String, byte[]> redisConnection) {
        return () -> {
            List<byte[]> time = redisConnection.sync().time();
            long redisMs = number(time.get(0)) * 1000 + number(time.get(1)) / 1000;
            long difference = Math.abs(System.currentTimeMillis() - redisMs);
            if (difference > MAX_CLOCK_DIFFERENCE_MS) log.warn("This machine's clock differs from Redis's by {} ms. Synchronise the clocks (NTP).", difference);
            return Health.up().withDetail("clockDifferenceMs", difference).build();
        };
    }

    private static long number(byte[] text) {
        return Long.parseLong(new String(text, StandardCharsets.UTF_8));
    }
}
