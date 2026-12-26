package com.dronez.server;

import org.springframework.web.socket.CloseStatus;

/** Codes the console and the drones react to (packages/contract/src/session.ts). */
public final class CloseCodes {
    public static final CloseStatus UNAUTHORIZED = new CloseStatus(4401, "Signed out, key revoked or replaced by a newer connection");
    public static final CloseStatus UNKNOWN_SITE = new CloseStatus(4404, "Unknown site");
    public static final CloseStatus NO_ANSWER = CloseStatus.SESSION_NOT_RELIABLE;

    private CloseCodes() {}
}
