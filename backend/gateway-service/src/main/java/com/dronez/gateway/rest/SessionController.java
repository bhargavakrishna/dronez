package com.dronez.gateway.rest;

import com.dronez.common.Tokens;
import com.dronez.common.model.Limits;
import com.dronez.common.model.Operator;
import com.dronez.data.Audit;
import com.dronez.data.TenantDb;
import com.dronez.data.auth.Caller;
import com.dronez.data.auth.SessionRepository;
import com.dronez.gateway.GatewayProperties;
import com.dronez.gateway.security.ApiException;
import com.dronez.gateway.security.RequestAddress;
import com.dronez.messaging.SharedLimiter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.Locale;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

@RestController
class SessionController {
    private static final Logger log = LoggerFactory.getLogger(SessionController.class);

    private final SessionRepository sessions;
    private final TenantDb db;
    private final GatewayProperties properties;
    /** Strict per account and address, so an attacker elsewhere cannot lock the real operator out. */
    private final SharedLimiter fromAddress;
    /** Looser per account alone, so one account cannot be guessed at from many addresses. The price: whoever has many can hold sign-in up. */
    private final SharedLimiter fromAnywhere;

    SessionController(SessionRepository sessions, TenantDb db, GatewayProperties properties, SharedLimiter.Factory limiters) {
        this.sessions = sessions;
        this.db = db;
        this.properties = properties;
        this.fromAddress = limiters.create("login-address", 10, 1 / 15.0);
        this.fromAnywhere = limiters.create("login-account", 100, 1 / 3.0);
    }

    record LoginRequest(
            @Pattern(regexp = Limits.ID) String tenant,
            @NotNull @Size(min = 1, max = 64) String username,
            @NotNull @Size(min = 1, max = 256) String password) {

        LoginRequest {
            tenant = tenant == null ? null : tenant.trim().toLowerCase(Locale.ROOT);
            username = username == null ? null : username.trim().toLowerCase(Locale.ROOT);
        }

        @Override
        public String toString() {
            return "LoginRequest[hidden]";
        }
    }

    record LoginResponse(String token, Operator operator, long expiresAt) {}

    record SessionResponse(Operator operator, long expiresAt) {}

    @PostMapping("/api/login")
    LoginResponse login(@Valid @RequestBody LoginRequest r, HttpServletRequest request) {
        if (r.tenant() == null) throw new ApiException(HttpStatus.BAD_REQUEST, "Organisation is required");
        String account = r.tenant() + "/" + r.username();
        if (!fromAddress.tryRemove(account + "@" + RequestAddress.of(request)) || !fromAnywhere.tryRemove(account)) {
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "Too many sign-in attempts. Wait a minute and try again.");
        }
        SessionRepository.SignedIn in = sessions.login(r.tenant(), r.username(), r.password(), properties.sessionTtl()).orElseThrow(() -> {
            log.warn("Failed sign-in from {}", RequestAddress.of(request));
            return new ApiException(HttpStatus.UNAUTHORIZED, "Invalid organisation, username or password");
        });
        Caller caller = in.caller();
        db.inTenant(caller.tenantId(), q -> Audit.record(q, caller.tenantId(), caller.username(), "sign_in", Map.of()));
        return new LoginResponse(in.token(), caller.operator(), caller.expiresAt());
    }

    @PostMapping("/api/logout")
    Map<String, Boolean> logout(@RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization) {
        String token = Tokens.bearer(authorization);
        if (token != null) sessions.logout(Tokens.hash(token));
        return Map.of("ok", true);
    }

    @GetMapping("/api/session")
    SessionResponse session(@AuthenticationPrincipal Caller caller) {
        return new SessionResponse(caller.operator(), caller.expiresAt());
    }

    @GetMapping("/healthz")
    Map<String, Boolean> health() {
        db.system(q -> q.sql("SELECT 1").query(Integer.class).single());
        return Map.of("ok", true);
    }
}
