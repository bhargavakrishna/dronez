package com.dronez.common.model;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

import java.util.List;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record Observation(
        @NotNull @Pattern(regexp = Limits.DRONE_ID) String droneId,
        @NotNull @DecimalMin("0") @DecimalMax("1") Double confidence,
        @Valid BBox bbox,
        @Size(max = 32) List<@NotNull @Valid ImagePoint> trail) {}
