package com.dronez.gateway;

import com.dronez.common.Json;
import com.dronez.data.Retention;
import com.dronez.data.provision.Provisioner;
import com.dronez.gateway.live.ConsoleConnections;
import com.dronez.gateway.live.ConsoleHandshake;
import com.dronez.server.Heartbeat;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import tools.jackson.databind.json.JsonMapper;

@Configuration(proxyBeanMethods = false)
@EnableWebSocket
class GatewayConfig {
    private static final long HOUR_MS = 3_600_000;

    @Bean
    JsonMapper jsonMapper() {
        return Json.MAPPER;
    }

    /** The handshake checks the origin itself, together with everything else. */
    @Bean
    WebSocketConfigurer consoles(ConsoleConnections connections, ConsoleHandshake handshake) {
        return registry -> registry.addHandler(connections, "/ws").addInterceptors(handshake).setAllowedOriginPatterns("*");
    }

    /** A database once used for development must not go live with accounts anyone can use. */
    @Bean
    @Profile("!dev")
    ApplicationRunner refuseDemoAccounts(Provisioner provisioner) {
        return args -> {
            if (provisioner.hasDemoSecrets()) {
                throw new IllegalStateException("This database contains the public demo accounts. Use a new database, or the dev profile on this machine only.");
            }
        };
    }

    @Bean
    ApplicationRunner retentionJob(Retention retention, Heartbeat heartbeat) {
        return args -> {
            Thread.startVirtualThread(retention::purgeExpired);
            heartbeat.every(HOUR_MS, retention::purgeExpired);
        };
    }
}
