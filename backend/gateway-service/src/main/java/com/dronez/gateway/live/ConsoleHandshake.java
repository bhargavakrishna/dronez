package com.dronez.gateway.live;

import com.dronez.common.Tokens;
import com.dronez.data.TenantDb;
import com.dronez.data.auth.Caller;
import com.dronez.data.auth.SessionRepository;
import com.dronez.data.site.SiteInfo;
import com.dronez.data.site.SiteRepository;
import com.dronez.gateway.GatewayProperties;
import com.dronez.server.GuardedHandshake;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.stereotype.Component;
import org.springframework.web.util.UriComponentsBuilder;

/** Operator consoles: /ws?site=, with the session token in the WebSocket sub-protocol to keep it out of logs. */
@Component
public class ConsoleHandshake extends GuardedHandshake {
    static final String PROTOCOL = "dronez.v1";
    static final String CALLER = "caller";
    static final String SITE = "site";
    private static final String TOKEN_PREFIX = "bearer.";

    private final List<String> allowedOrigins;
    private final SessionRepository sessions;
    private final TenantDb db;
    private final SiteRepository sites;
    private final ConsoleConnections connections;

    ConsoleHandshake(GatewayProperties properties, SessionRepository sessions, TenantDb db, SiteRepository sites, ConsoleConnections connections) {
        super(properties.proxyHops());
        this.allowedOrigins = properties.allowedOrigins();
        this.sessions = sessions;
        this.db = db;
        this.sites = sites;
        this.connections = connections;
    }

    @Override
    protected Optional<HttpStatus> refuse(ServerHttpRequest request, Map<String, Object> attributes) {
        String origin = request.getHeaders().getOrigin();
        if (origin == null || !allowedOrigins.contains(origin)) return Optional.of(HttpStatus.FORBIDDEN);
        Optional<Caller> caller = token(request).map(Tokens::hash).flatMap(sessions::resolve);
        if (caller.isEmpty()) return Optional.of(HttpStatus.UNAUTHORIZED);
        String siteId = UriComponentsBuilder.fromUri(request.getURI()).build().getQueryParams().getFirst(SITE);
        Optional<SiteInfo> site = db.tenant(caller.get().tenantId(), q -> sites.find(q, caller.get(), siteId == null ? "" : siteId));
        if (site.isEmpty()) return Optional.of(HttpStatus.NOT_FOUND);
        if (connections.isFull()) return Optional.of(HttpStatus.SERVICE_UNAVAILABLE);
        if (connections.isFullFor(caller.get())) return Optional.of(HttpStatus.TOO_MANY_REQUESTS);
        attributes.put(CALLER, caller.get());
        attributes.put(SITE, site.get());
        return Optional.empty();
    }

    private static Optional<String> token(ServerHttpRequest request) {
        return request.getHeaders().getValuesAsList("Sec-WebSocket-Protocol").stream().flatMap(v -> Arrays.stream(v.split(",")))
                .map(String::trim).filter(v -> v.startsWith(TOKEN_PREFIX)).map(v -> v.substring(TOKEN_PREFIX.length())).findFirst();
    }
}
