package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;

/** What the server sends a drone. */
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = "type")
@JsonSubTypes({
        @JsonSubTypes.Type(value = Downlink.Hello.class, name = "hello"),
        @JsonSubTypes.Type(value = Downlink.CommandMessage.class, name = "command"),
        @JsonSubTypes.Type(value = Downlink.Takeover.class, name = "takeover")})
public sealed interface Downlink {

    /** {@code serverTime} lets the drone judge {@code expiresAt} by the server's clock, not its own. */
    record Hello(String droneId, String siteId, int epoch, long serverTime) implements Downlink {}

    record CommandMessage(String id, long expiresAt, Command command) implements Downlink {}

    /** Between servers only: a newer connection for this drone exists, so an older one must close. */
    record Takeover(int epoch) implements Downlink {}
}
