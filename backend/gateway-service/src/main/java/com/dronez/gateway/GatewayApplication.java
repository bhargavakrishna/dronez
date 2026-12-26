package com.dronez.gateway;

import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

/** Serves the command centres: REST, live view and video. Run as many as needed behind a load balancer. */
@SpringBootApplication(scanBasePackages = {"com.dronez.gateway", "com.dronez.server", "com.dronez.data", "com.dronez.messaging", "com.dronez.face"})
@ConfigurationPropertiesScan("com.dronez.gateway")
public class GatewayApplication {

    public static SpringApplicationBuilder builder() {
        return new SpringApplicationBuilder(GatewayApplication.class).properties("spring.config.name=gateway-service");
    }

    public static void main(String[] args) {
        builder().run(args);
    }
}
