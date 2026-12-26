package com.dronez.data;

import java.util.function.Consumer;
import java.util.function.Function;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionTemplate;

/** The only way to the database. Every call is one transaction. */
public final class TenantDb {
    private final JdbcClient app;
    private final TransactionTemplate appTransaction;
    private final JdbcClient admin;
    private final TransactionTemplate adminTransaction;

    TenantDb(JdbcClient app, TransactionTemplate appTransaction, JdbcClient admin, TransactionTemplate adminTransaction) {
        this.app = app;
        this.appTransaction = appTransaction;
        this.admin = admin;
        this.adminTransaction = adminTransaction;
    }

    /** Can only see and change this tenant's rows. Use for everything a user or a drone does. */
    public <T> T tenant(String tenantId, Function<JdbcClient, T> work) {
        return appTransaction.execute(status -> {
            app.sql("SELECT set_config('app.tenant_id', :tenant, true)").param("tenant", tenantId).query(String.class).single();
            return work.apply(app);
        });
    }

    public void inTenant(String tenantId, Consumer<JdbcClient> work) {
        tenant(tenantId, q -> {
            work.accept(q);
            return true;
        });
    }

    /** Bypasses tenant isolation: sign-in, session and device-key lookup, provisioning, retention only. */
    public <T> T system(Function<JdbcClient, T> work) {
        return adminTransaction.execute(status -> work.apply(admin));
    }

    public void inSystem(Consumer<JdbcClient> work) {
        system(q -> {
            work.accept(q);
            return true;
        });
    }
}
