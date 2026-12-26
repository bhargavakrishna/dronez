package com.dronez.gateway;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotEmpty;
import java.time.Duration;
import java.util.List;
import org.hibernate.validator.constraints.time.DurationMax;
import org.hibernate.validator.constraints.time.DurationMin;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties("dronez.gateway")
public record GatewayProperties(
        @NotEmpty List<String> allowedOrigins,
        @Min(0) @Max(5) int proxyHops,
        @DurationMin(minutes = 5) @DurationMax(days = 7) Duration sessionTtl) {}
