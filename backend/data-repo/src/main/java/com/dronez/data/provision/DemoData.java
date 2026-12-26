package com.dronez.data.provision;

import com.dronez.common.model.OperatorRole;
import com.dronez.data.provision.TenantFile.Center;
import com.dronez.data.provision.TenantFile.MissionEntry;
import com.dronez.data.provision.TenantFile.SiteEntry;
import com.dronez.data.provision.TenantFile.User;
import com.dronez.data.provision.TenantFile.WatchlistEntry;
import java.util.List;

/** DEVELOPMENT ONLY. Public values, loaded only by the {@code dev} profile on this machine. Password: dronez-demo-66b459 */
public final class DemoData {
    public static final String DEVICE_KEY = "dz_demo_key_for_local_development_only";
    public static final String PASSWORD_HASH = "scrypt:16384:8:1:e7658r6SlOAOppGtxRnWZQ==:6v9Cs0OrXEwSuQ3GfJo39SSCv/flH/qlsmOerIY6CEc=";

    private static final MissionEntry WAREHOUSE = new MissionEntry("warehouse-security", "Warehouse security");

    public static final TenantFile DEMO = new TenantFile("demo", "Demo Security", true, null, null,
            List.of(new WatchlistEntry("trespass", "Trespass notice")),
            List.of(new SiteEntry("blr-perimeter", "Hyderabad HITEC City", "One live drone patrolling the campus.",
                            new MissionEntry("perimeter-patrol", "Perimeter patrol"), 17.4474, 78.3762, null, true,
                            List.of("trespass"), List.of("UAV-01")),
                    new SiteEntry("hosur-wh7", "Hosur Warehouse 7", "No drone connected yet.", WAREHOUSE, 12.7409, 77.8253,
                            null, false, null, List.of("UAV-02"))),
            List.of(new Center("bengaluru", "Hyderabad centre", List.of("blr-perimeter", "hosur-wh7")),
                    new Center("hosur", "Hosur centre", List.of("hosur-wh7"))),
            List.of(user("admin", "Demo Admin", OperatorRole.ADMIN, null),
                    user("operator", "Demo Operator", OperatorRole.OPERATOR, "bengaluru"),
                    user("viewer", "Demo Viewer", OperatorRole.VIEWER, "bengaluru"),
                    user("hosur", "Hosur Operator", OperatorRole.OPERATOR, "hosur")));

    public static final TenantFile ACME = new TenantFile("acme", "Acme Logistics", false, null, null, null,
            List.of(new SiteEntry("acme-yard", "Acme Yard", "A second organisation, to show the separation.", WAREHOUSE,
                    13.0827, 80.2707, null, false, null, null)),
            null, List.of(user("operator", "Acme Operator", OperatorRole.OPERATOR, null)));

    private DemoData() {}

    public static void load(Provisioner provisioner) {
        provisioner.apply(DEMO);
        provisioner.apply(ACME);
        provisioner.setDroneKey("demo", "UAV-01", DEVICE_KEY);
    }

    private static User user(String username, String name, OperatorRole role, String center) {
        return new User(username, name, role, PASSWORD_HASH, center, false);
    }
}
