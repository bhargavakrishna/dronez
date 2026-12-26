package com.dronez.ingest;

import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

/** Holds the drones' connections. Run as many as needed: any drone may connect to any of them. */
@SpringBootApplication(scanBasePackages = {"com.dronez.ingest", "com.dronez.server", "com.dronez.data", "com.dronez.messaging"})
@ConfigurationPropertiesScan("com.dronez.ingest")
public class IngestApplication {

    public static SpringApplicationBuilder builder() {
        return new SpringApplicationBuilder(IngestApplication.class).properties("spring.config.name=ingest-service");
    }

    public static void main(String[] args) {
        builder().run(args);
    }
}
