package com.dronez.gateway.security;

import com.dronez.common.ClientAddress;
import com.dronez.common.limit.KeyedLimiter;
import com.dronez.common.limit.TokenBucket;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Collections;
import org.springframework.http.HttpStatus;
import org.springframework.web.filter.OncePerRequestFilter;

/** A ceiling per address, on this node. Sign-in has its own, stricter limits shared by every node. */
class RateLimitFilter extends OncePerRequestFilter {
    static final String ADDRESS = RateLimitFilter.class.getName() + ".address";
    private static final int PER_MINUTE = 600;
    /** Sign-in and enrolment cost far more than reading. */
    private static final int EXPENSIVE_PER_MINUTE = 30;

    private final KeyedLimiter all = new KeyedLimiter(PER_MINUTE, PER_MINUTE / 60.0);
    private final KeyedLimiter expensive = new KeyedLimiter(EXPENSIVE_PER_MINUTE, EXPENSIVE_PER_MINUTE / 60.0);
    private final int proxyHops;

    RateLimitFilter(int proxyHops) {
        this.proxyHops = proxyHops;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain) throws ServletException, IOException {
        String address = ClientAddress.of(request.getRemoteAddr(), String.join(",", Collections.list(request.getHeaders("X-Forwarded-For"))), proxyHops);
        request.setAttribute(ADDRESS, address);
        TokenBucket bucket = all.bucket(address);
        boolean allowed = bucket.tryRemove() && (!isExpensive(request) || expensive.tryRemove(request.getServletPath() + "@" + address));
        response.setHeader("X-RateLimit-Limit", Integer.toString(PER_MINUTE));
        response.setHeader("X-RateLimit-Remaining", Integer.toString(bucket.remaining()));
        if (allowed) {
            chain.doFilter(request, response);
        } else {
            ApiErrors.write(response, HttpStatus.TOO_MANY_REQUESTS, "Too many requests. Wait a minute and try again.");
        }
    }

    /** The decoded path, as routing sees it: /api/%6Cogin is sign-in too. */
    private static boolean isExpensive(HttpServletRequest r) {
        return "POST".equals(r.getMethod()) && ("/api/login".equals(r.getServletPath()) || "/api/subjects".equals(r.getServletPath()));
    }
}
