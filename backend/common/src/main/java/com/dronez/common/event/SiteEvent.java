package com.dronez.common.event;

import com.dronez.common.model.DroneState;
import com.dronez.common.model.Sighting;
import com.dronez.common.model.Steering;
import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;

/** Everything that happens at a site, sent to every node with a console watching it. */
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = "kind")
@JsonSubTypes({
        @JsonSubTypes.Type(value = SiteEvent.StateChanged.class, name = "state"),
        @JsonSubTypes.Type(value = SiteEvent.SightingChanged.class, name = "sighting"),
        @JsonSubTypes.Type(value = SiteEvent.SteeringChanged.class, name = "steering"),
        @JsonSubTypes.Type(value = SiteEvent.CommandAcked.class, name = "ack")})
public sealed interface SiteEvent {

    record StateChanged(DroneState state) implements SiteEvent {}

    record SightingChanged(Sighting sighting) implements SiteEvent {}

    record SteeringChanged(Steering steering) implements SiteEvent {}

    record CommandAcked(String id, String error) implements SiteEvent {}
}
