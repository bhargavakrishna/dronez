package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;

import java.util.List;

/** What a console receives on /ws. */
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = "type")
@JsonSubTypes({
        @JsonSubTypes.Type(value = ServerMessage.Snapshot.class, name = "snapshot"),
        @JsonSubTypes.Type(value = ServerMessage.Failure.class, name = "error"),
        @JsonSubTypes.Type(value = ServerMessage.Welcome.class, name = "welcome"),
        @JsonSubTypes.Type(value = ServerMessage.SightingUpdate.class, name = "sighting")})
public sealed interface ServerMessage {

    record Snapshot(
            double timeS,
            int healthScore,
            Formation formation,
            SwarmConstraints constraints,
            GeoPosition target,
            GeoPosition base,
            List<DroneTelemetry> drones,
            List<Object> links,
            List<Alert> alerts,
            List<Detection> detections) implements ServerMessage {}

    record Failure(String message) implements ServerMessage {}

    record Welcome(Site site, Operator operator) implements ServerMessage {}

    record SightingUpdate(Sighting sighting) implements ServerMessage {}
}
