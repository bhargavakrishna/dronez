package com.dronez.recognition;

import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

/** Looks for watchlist faces in drone video. Run more to handle more drones: workers share them out themselves. */
@SpringBootApplication(scanBasePackages = {"com.dronez.recognition", "com.dronez.server", "com.dronez.data", "com.dronez.messaging", "com.dronez.face"})
@ConfigurationPropertiesScan("com.dronez.recognition")
public class FaceApplication {

    public static SpringApplicationBuilder builder() {
        return new SpringApplicationBuilder(FaceApplication.class).properties("spring.config.name=face-service");
    }

    public static void main(String[] args) {
        builder().run(args);
    }
}
