package com.dronez.data;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(DatabaseProperties.class)
class DatabaseConfig {
    private static final String IS_UNSAFE = """
            SELECT r.rolsuper OR r.rolbypassrls
                OR EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND pg_has_role(current_user, tableowner, 'MEMBER'))
              FROM pg_roles r WHERE r.rolname = current_user""";

    /** Brings the tables up to date first. Safe when many programs start together: Flyway takes a lock. */
    @Bean
    HikariDataSource adminDataSource(DatabaseProperties p) {
        HikariDataSource source = pool("admin", p.adminUrl(), p.adminPoolSize());
        Flyway.configure().dataSource(source).load().migrate();
        return source;
    }

    @Bean
    HikariDataSource appDataSource(DatabaseProperties p, HikariDataSource adminDataSource) {
        HikariDataSource source = pool("app", p.url(), p.poolSize());
        if (JdbcClient.create(source).sql(IS_UNSAFE).query(Boolean.class).single()) {
            source.close();
            throw new IllegalStateException(
                    "DATABASE_URL must use a role that row-level security applies to (not the owner or a superuser)");
        }
        return source;
    }

    @Bean
    TenantDb tenantDb(HikariDataSource appDataSource, HikariDataSource adminDataSource) {
        return new TenantDb(JdbcClient.create(appDataSource), transactions(appDataSource),
                JdbcClient.create(adminDataSource), transactions(adminDataSource));
    }

    private static TransactionTemplate transactions(DataSource source) {
        return new TransactionTemplate(new JdbcTransactionManager(source));
    }

    private static HikariDataSource pool(String name, String address, int size) {
        DatabaseUrl url = DatabaseUrl.parse(address);
        HikariConfig config = new HikariConfig();
        config.setPoolName(name);
        config.setJdbcUrl(url.jdbcUrl());
        config.setUsername(url.username());
        config.setPassword(url.password());
        config.setMaximumPoolSize(size);
        config.setMinimumIdle(1);
        config.setConnectionTimeout(5000);
        // The server ends slow statements itself. This is for when the server has vanished without a word.
        config.addDataSourceProperty("socketTimeout", "30");
        config.addDataSourceProperty("options", "-c statement_timeout=15000");
        return new HikariDataSource(config);
    }
}
