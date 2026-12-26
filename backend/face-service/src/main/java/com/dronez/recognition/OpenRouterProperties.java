package com.dronez.recognition;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("dronez.open-router")
public record OpenRouterProperties(String apiKey, String model, String baseUrl) {

    boolean enabled() {
        return apiKey != null && !apiKey.isBlank();
    }

    @Override
    public String toString() {
        return "OpenRouterProperties[model=" + model + "]";
    }
}
