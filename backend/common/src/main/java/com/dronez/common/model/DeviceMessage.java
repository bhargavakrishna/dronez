package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

import java.util.List;

/**
 * What a drone may send as text on /ingest. Its organisation, site and id come from its key: nothing here
 * can change them.
 */
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = "type")
@JsonSubTypes({
        @JsonSubTypes.Type(value = DeviceMessage.Telemetry.class, name = "telemetry"),
        @JsonSubTypes.Type(value = DeviceMessage.Detections.class, name = "detections"),
        @JsonSubTypes.Type(value = DeviceMessage.Ack.class, name = "ack")})
public sealed interface DeviceMessage {

    /** {@code motorHealth} is left out when the airframe cannot report it; the console then shows "n/a". */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Telemetry(
            @NotNull @Valid GeoPosition position,
            @NotNull @DecimalMin("0") @DecimalMax("1000") Double speedMps,
            @NotNull @DecimalMin("0") @DecimalMax("1000000") Double gpsErrorM,
            @NotNull @DecimalMin("0") @DecimalMax("100") Double battery,
            @NotNull DroneRole role,
            @Valid Gimbal gimbal,
            @NotNull @DecimalMin("-720") @DecimalMax("720") Double headingDeg,
            @DecimalMin("0") @DecimalMax("1") Double motorHealth,
            @Size(max = 20) List<@NotNull @Valid GeoPosition> intent,
            @DecimalMin("5") @DecimalMax("170") Double hfovDeg) implements DeviceMessage {

        public Telemetry {
            gimbal = gimbal == null ? Gimbal.STRAIGHT_DOWN : gimbal;
            intent = intent == null ? List.of() : intent;
            hfovDeg = hfovDeg == null ? 70.0 : hfovDeg;
        }
    }

    /** {@code timeS} is the drone's own clock, on the same scale as the times inside the detections. */
    record Detections(
            @NotNull @DecimalMin("0") @DecimalMax("1e12") Double timeS,
            @NotNull @Size(max = 100) List<@NotNull @Valid Detection> detections) implements DeviceMessage {}

    record Ack(@NotNull @Size(min = 1, max = 64) String id, @Size(max = 200) String error) implements DeviceMessage {}
}
