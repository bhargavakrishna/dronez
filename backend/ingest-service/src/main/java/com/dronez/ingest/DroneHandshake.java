package com.dronez.ingest;

import com.dronez.common.Tokens;
import com.dronez.data.drone.DroneIdentity;
import com.dronez.data.drone.DroneRepository;
import com.dronez.server.GuardedHandshake;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.stereotype.Component;

/** A drone's secret key alone decides which organisation, site and drone it is. */
@Component
class DroneHandshake extends GuardedHandshake {
    static final String IDENTITY = "drone";
    private static final Pattern KEY = Pattern.compile("dz_[A-Za-z0-9_-]{20,64}");

    private final DroneRepository drones;
    private final DroneConnections connections;

    DroneHandshake(IngestProperties properties, DroneRepository drones, DroneConnections connections) {
        super(properties.proxyHops());
        this.drones = drones;
        this.connections = connections;
    }

    @Override
    protected Optional<HttpStatus> refuse(ServerHttpRequest request, Map<String, Object> attributes) {
        String key = Tokens.bearer(request.getHeaders().getFirst(HttpHeaders.AUTHORIZATION));
        if (key == null || !KEY.matcher(key).matches()) return Optional.of(HttpStatus.UNAUTHORIZED);
        if (connections.isFull()) return Optional.of(HttpStatus.SERVICE_UNAVAILABLE);
        Optional<DroneIdentity> drone = drones.identify(key);
        drone.ifPresent(d -> attributes.put(IDENTITY, d));
        return drone.isPresent() ? Optional.empty() : Optional.of(HttpStatus.UNAUTHORIZED);
    }
}
