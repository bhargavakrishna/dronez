package com.dronez.recognition;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties("dronez.faces")
public record FaceProperties(
        @DecimalMin("0.36") @DecimalMax("0.95") double threshold,
        @Min(24) @Max(400) int minPixels,
        @Min(1) int maxDrones,
        @Min(0) @Max(256) int parallelism) {}
