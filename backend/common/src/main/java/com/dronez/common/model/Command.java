package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

/** What an operator can ask for. The {@code type} field picks the kind; unknown kinds are refused. */
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = "type")
@JsonSubTypes({
        @JsonSubTypes.Type(value = Command.SetGimbal.class, name = "set_gimbal"),
        @JsonSubTypes.Type(value = Command.SetFormation.class, name = "set_formation"),
        @JsonSubTypes.Type(value = Command.SetConstraints.class, name = "set_constraints"),
        @JsonSubTypes.Type(value = Command.MoveTo.class, name = "move_to"),
        @JsonSubTypes.Type(value = Command.SwapWithReserve.class, name = "swap_with_reserve"),
        @JsonSubTypes.Type(value = Command.ReturnToBase.class, name = "return_to_base")})
public sealed interface Command {

    /** The one drone this is for, or null for every drone at the site. */
    default String droneId() {
        return null;
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record SetGimbal(@Pattern(regexp = Limits.DRONE_ID) String droneId, @NotNull @Valid Gimbal gimbal) implements Command {}

    record SetFormation(@NotNull Formation formation) implements Command {}

    record SetConstraints(@NotNull @Valid SwarmConstraints constraints) implements Command {}

    record MoveTo(@NotNull @Valid Target position) implements Command {}

    record SwapWithReserve(@NotNull @Pattern(regexp = Limits.DRONE_ID) String droneId) implements Command {}

    record ReturnToBase(@NotNull @Pattern(regexp = Limits.DRONE_ID) String droneId) implements Command {}

    /** Flying lower than 10 m or higher than 200 m on command is never allowed. */
    record Target(
            @NotNull @DecimalMin("-90") @DecimalMax("90") Double lat,
            @NotNull @DecimalMin("-180") @DecimalMax("180") Double lon,
            @NotNull @DecimalMin("10") @DecimalMax("200") Double alt) {

        public GeoPosition toPosition() {
            return new GeoPosition(lat, lon, alt);
        }
    }
}
