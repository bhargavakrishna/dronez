package com.dronez.ingest;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

@Configuration(proxyBeanMethods = false)
@EnableWebSocket
class IngestConfig implements WebSocketConfigurer {
    private final DroneConnections connections;
    private final DroneHandshake handshake;

    IngestConfig(DroneConnections connections, DroneHandshake handshake) {
        this.connections = connections;
        this.handshake = handshake;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(connections, "/ingest").addInterceptors(handshake);
    }
}
