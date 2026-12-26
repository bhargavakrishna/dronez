package com.dronez.gateway.live;

import com.dronez.common.Geo;
import com.dronez.common.event.SiteEvent;
import com.dronez.common.model.Command;
import com.dronez.common.model.DroneState;
import com.dronez.common.model.Downlink;
import com.dronez.common.model.OperatorRole;
import com.dronez.data.Audit;
import com.dronez.data.TenantDb;
import com.dronez.data.auth.Caller;
import com.dronez.data.site.ControlLease;
import com.dronez.data.site.SiteInfo;
import com.dronez.data.site.SiteRepository;
import com.dronez.messaging.Bus;
import com.dronez.messaging.Channels;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/** Checks, leases, audits, sends, and waits for the drone's own confirmation. */
@Component
class CommandService {
    private static final Logger log = LoggerFactory.getLogger(CommandService.class);
    private static final long COMMAND_TTL_MS = 3000;
    private static final long ACK_TIMEOUT_MS = 5000;

    private final TenantDb db;
    private final Bus bus;
    private final SiteRepository sites;

    CommandService(TenantDb db, Bus bus, SiteRepository sites) {
        this.db = db;
        this.bus = bus;
        this.sites = sites;
    }

    /** Why it cannot be sent, or which drones it goes to. */
    private record Plan(String problem, List<String> targets) {
        static Plan refuse(String problem) {
            return new Plan(problem, List.of());
        }
    }

    /** The problem to show the operator, or empty when the drone accepted it. */
    Optional<String> execute(Caller caller, SiteHub hub, Command command) {
        if (caller.operator().role() == OperatorRole.VIEWER) return Optional.of("View-only account: commands are disabled");
        Plan plan = plan(command, hub, System.currentTimeMillis());
        if (plan.problem() != null) return Optional.of(plan.problem());
        Optional<String> refused = takeControl(caller, hub.site(), plan.targets(), command);
        if (refused.isPresent()) return refused;
        List<CompletableFuture<Optional<String>>> answers = plan.targets().stream().map(d -> send(caller.tenantId(), hub, d, command)).toList();
        Optional<String> failed = answers.stream().map(CompletableFuture::join).flatMap(Optional::stream).findFirst();
        if (failed.isEmpty()) remember(caller.tenantId(), hub.site(), command);
        return failed;
    }

    private static Plan plan(Command command, SiteHub hub, long now) {
        if (command instanceof Command.SetFormation) return Plan.refuse("Formations need a swarm. This site flies individual drones.");
        if (command instanceof Command.SwapWithReserve) return Plan.refuse("This site has no reserve drones to swap in.");
        List<String> online = hub.states().stream().filter(s -> s.isOnline(now)).map(DroneState::droneId).toList();
        String wanted = command.droneId();
        if (wanted != null) {
            return online.contains(wanted) ? new Plan(null, List.of(wanted)) : Plan.refuse(wanted + " is offline. The command was not sent.");
        }
        if (online.isEmpty()) return Plan.refuse("No drone is online. The command was not sent.");
        if (command instanceof Command.MoveTo move) {
            // Sending several drones to one point would fly them into each other.
            if (online.size() > 1) return Plan.refuse("Moving several drones at once is not supported yet.");
            if (Geo.distanceM(hub.site().location(), move.position().toPosition().ground()) > hub.site().geofenceM()) {
                return Plan.refuse(String.format(Locale.ROOT, "Target is outside the %.1f km operating area", hub.site().geofenceM() / 1000.0));
            }
        }
        return new Plan(null, online);
    }

    private Optional<String> takeControl(Caller caller, SiteInfo site, List<String> targets, Command command) {
        return db.tenant(caller.tenantId(), q -> {
            // Bringing a drone home is a safety action: anyone allowed to command may do it at any time.
            if (!(command instanceof Command.ReturnToBase)) {
                Optional<String> holder = ControlLease.take(q, caller, site.id());
                if (holder.isPresent()) {
                    return Optional.of(holder.get() + " is in control. Control frees up " + ControlLease.SECONDS + " s after their last command.");
                }
            }
            Audit.record(q, caller.tenantId(), caller.username(), "command", Map.of("site", site.id(), "drones", targets, "command", command));
            return Optional.empty();
        });
    }

    private CompletableFuture<Optional<String>> send(String tenantId, SiteHub hub, String droneId, Command command) {
        String id = UUID.randomUUID().toString();
        CompletableFuture<Optional<String>> answer = hub.awaitAck(id, ACK_TIMEOUT_MS);
        bus.publishJson(Channels.downlink(tenantId, droneId), new Downlink.CommandMessage(id, System.currentTimeMillis() + COMMAND_TTL_MS, command));
        return answer;
    }

    private void remember(String tenantId, SiteInfo site, Command command) {
        try {
            db.tenant(tenantId, q -> sites.saveSteering(q, site.id(), command))
                    .ifPresent(s -> bus.publishJson(Channels.site(tenantId, site.id()), new SiteEvent.SteeringChanged(s)));
        } catch (RuntimeException e) {
            // The drone has already accepted: do not tell the operator that the command failed.
            log.error("Site settings not stored for {}", site.id(), e);
        }
    }
}
