package com.dronez.gateway.security;

/** What a signed-in user may do beyond looking. */
final class Access {
    /** Command drones and judge matches. */
    static final String OPERATE = "operate";
    /** Watchlists and the audit log. These cover the whole organisation, so an admin of one centre does not qualify. */
    static final String ADMINISTER = "administer";

    private Access() {}
}
