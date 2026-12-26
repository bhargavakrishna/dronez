package com.dronez.data;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Two logins: {@code url} must be an ordinary role that row-level security applies to; {@code adminUrl} owns the
 * tables. Even injected SQL on the request path cannot step outside its tenant.
 */
@ConfigurationProperties("dronez.database")
public record DatabaseProperties(String url, String adminUrl, @DefaultValue("15") int poolSize, @DefaultValue("5") int adminPoolSize) {

    public DatabaseProperties {
        if (url == null || url.isBlank() || adminUrl == null || adminUrl.isBlank()) {
            throw new IllegalArgumentException("Set DATABASE_URL and DATABASE_ADMIN_URL together");
        }
    }

    @Override
    public String toString() {
        return "DatabaseProperties[hidden]";
    }
}
