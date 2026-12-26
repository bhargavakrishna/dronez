package com.dronez.gateway.security;

import jakarta.servlet.http.HttpServletRequest;

/** The caller's address as the rate limiter worked it out. */
public final class RequestAddress {
    private RequestAddress() {}

    public static String of(HttpServletRequest request) {
        return (String) request.getAttribute(RateLimitFilter.ADDRESS);
    }
}
