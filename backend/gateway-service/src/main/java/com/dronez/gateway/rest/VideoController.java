package com.dronez.gateway.rest;

import com.dronez.common.model.Limits;
import com.dronez.data.TenantDb;
import com.dronez.data.auth.Caller;
import com.dronez.data.auth.SessionRepository;
import com.dronez.data.auth.VideoTicketRepository;
import com.dronez.data.auth.VideoTicketRepository.Ticket;
import com.dronez.data.site.SiteRepository;
import com.dronez.gateway.security.ApiException;
import com.dronez.messaging.Bus;
import com.dronez.messaging.Channels;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import java.io.IOException;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Real camera pictures as MJPEG, which every browser shows in a plain {@code <img>}. */
@RestController
class VideoController {
    private static final Logger log = LoggerFactory.getLogger(VideoController.class);
    private static final long TICKET_TTL_MS = 30_000;

    private final TenantDb db;
    private final Bus bus;
    private final SessionRepository sessions;
    private final SiteRepository sites;
    private final VideoTicketRepository tickets;
    private final VideoStreams streams;

    VideoController(TenantDb db, Bus bus, SessionRepository sessions, SiteRepository sites, VideoTicketRepository tickets, VideoStreams streams) {
        this.db = db;
        this.bus = bus;
        this.sessions = sessions;
        this.sites = sites;
        this.tickets = tickets;
        this.streams = streams;
    }

    record TicketRequest(@NotNull @Pattern(regexp = Limits.ID) String siteId, @NotNull @Pattern(regexp = Limits.DRONE_ID) String droneId) {}

    record TicketResponse(String ticket, long expiresAt, String url) {}

    @PostMapping("/api/video/ticket")
    TicketResponse ticket(@AuthenticationPrincipal Caller caller, @Valid @RequestBody TicketRequest r) {
        Ticket t = new Ticket(caller.tokenHash(), r.siteId(), r.droneId());
        if (viewer(t).isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "Unknown site or drone");
        long expiresAt = System.currentTimeMillis() + TICKET_TTL_MS;
        String secret = tickets.issue(t, expiresAt);
        return new TicketResponse(secret, expiresAt, "/api/video/stream?ticket=" + secret);
    }

    /** Holds this request's (virtual) thread for as long as someone is watching. */
    @GetMapping("/api/video/stream")
    void stream(@RequestParam(defaultValue = "") String ticket, HttpServletResponse response) {
        Ticket t = tickets.redeem(ticket).orElseThrow(VideoController::invalid);
        Caller caller = viewer(t).orElseThrow(VideoController::invalid);
        try (VideoStreams.Stream stream = streams.open(caller);
             Bus.Subscription ignored = bus.subscribe(Channels.frames(caller.tenantId(), t.droneId()), stream::offer)) {
            stream.run(response, () -> viewer(t).isPresent());
        } catch (IOException e) {
            log.debug("Viewer left: {}", e.getMessage());
        }
    }

    /** The ticket's owner, if they are still signed in and may still see this drone. */
    private Optional<Caller> viewer(Ticket t) {
        return sessions.resolve(t.tokenHash()).filter(c -> db.tenant(c.tenantId(),
                q -> sites.find(q, c, t.siteId()).isPresent() && sites.hasDrone(q, t.siteId(), t.droneId())));
    }

    private static ApiException invalid() {
        return new ApiException(HttpStatus.UNAUTHORIZED, "Invalid or expired stream ticket");
    }
}
