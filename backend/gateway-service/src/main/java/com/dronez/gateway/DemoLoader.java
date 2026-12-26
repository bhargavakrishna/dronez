package com.dronez.gateway;

import com.dronez.data.provision.DemoData;
import com.dronez.data.provision.Provisioner;
import java.net.InetAddress;
import java.net.UnknownHostException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

/** DEVELOPMENT ONLY: accounts whose password is public. Refuses to start where other machines could connect. */
@Configuration(proxyBeanMethods = false)
@Profile("dev")
class DemoLoader {
    private static final Logger log = LoggerFactory.getLogger(DemoLoader.class);

    @Bean
    ApplicationRunner loadDemo(Provisioner provisioner, @Value("${server.address}") String address) throws UnknownHostException {
        if (!InetAddress.getByName(address).isLoopbackAddress()) {
            throw new IllegalStateException("The dev profile loads public demo accounts, so it only runs on this machine (SERVER_HOST=127.0.0.1)");
        }
        return args -> {
            DemoData.load(provisioner);
            log.warn("Development mode: demo accounts loaded (organisations: demo, acme)");
        };
    }
}
