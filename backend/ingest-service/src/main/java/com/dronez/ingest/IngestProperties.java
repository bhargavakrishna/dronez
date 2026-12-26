package com.dronez.ingest;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties("dronez.ingest")
public record IngestProperties(@Min(0) @Max(5) int proxyHops, @Min(1) int maxDrones, @Min(10) @Max(10_000) int faceSampleMs) {}
