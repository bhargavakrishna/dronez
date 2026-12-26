package com.dronez.gateway.rest;

import com.dronez.common.limit.KeyedLimiter;
import com.dronez.common.model.Limits;
import com.dronez.data.Audit;
import com.dronez.data.TenantDb;
import com.dronez.data.auth.Caller;
import com.dronez.data.face.SightingRepository;
import com.dronez.data.face.WatchlistRepository;
import com.dronez.data.face.WatchlistRepository.Enrolment;
import com.dronez.data.face.WatchlistRepository.Subject;
import com.dronez.data.face.WatchlistRepository.Watchlist;
import com.dronez.face.FaceModels;
import com.dronez.gateway.security.ApiException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Who the organisation is looking for. Organisation-wide admins only. */
@RestController
class SubjectController {
    private static final int MAX_WANTED = 10;
    private final TenantDb db;
    private final WatchlistRepository watchlists;
    private final EnrolmentPhotos photos;
    private final VideoFinder finder;
    private final SightingRepository sightings;
    /** A search is many requests but one act: it goes in the audit log once per ten minutes. */
    private final KeyedLimiter notes = new KeyedLimiter(1, 1 / 600.0);

    SubjectController(TenantDb db, WatchlistRepository watchlists, EnrolmentPhotos photos, VideoFinder finder, SightingRepository sightings) {
        this.db = db;
        this.watchlists = watchlists;
        this.photos = photos;
        this.finder = finder;
        this.sightings = sightings;
    }

    /**
     * @param id         your own case or file reference, not a name: identities stay in your system of record
     * @param legalBasis why you are allowed to look for this person
     * @param photo      one clear photo of only this person: JPEG, PNG or WebP as Base64
     */
    record EnrolRequest(
            @NotNull @Pattern(regexp = Limits.SUBJECT_ID) String id,
            @NotNull @Pattern(regexp = Limits.ID) String watchlistId,
            @NotNull @Size(min = 1, max = 200) @Pattern(regexp = "[\\p{L}\\p{N} _.,:;()#%/+'&-]+") String legalBasis,
            @NotNull @Min(1) @Max(365) Integer expiresInDays,
            @NotNull @Size(max = 8_000_000) String photo) {

        EnrolRequest {
            legalBasis = legalBasis == null ? null : legalBasis.trim();
        }
    }

    @GetMapping("/api/watchlists")
    Map<String, List<Watchlist>> watchlists(@AuthenticationPrincipal Caller caller) {
        return Map.of("watchlists", db.tenant(caller.tenantId(), watchlists::watchlists));
    }

    @GetMapping("/api/subjects")
    Map<String, List<Subject>> subjects(@AuthenticationPrincipal Caller caller) {
        return Map.of("subjects", db.tenant(caller.tenantId(), watchlists::subjects));
    }

    @PostMapping("/api/subjects")
    @ResponseStatus(HttpStatus.CREATED)
    Map<String, Boolean> enrol(@AuthenticationPrincipal Caller caller, @Valid @RequestBody EnrolRequest r) {
        EnrolmentPhotos.Face face = photos.read(r.photo());
        long expiresAt = System.currentTimeMillis() + Duration.ofDays(r.expiresInDays()).toMillis();
        WatchlistRepository.Outcome outcome = db.tenant(caller.tenantId(), q -> {
            var result = watchlists.enrol(q, caller.tenantId(), new Enrolment(r.id(), r.watchlistId(), r.legalBasis(), caller.username(), expiresAt,
                    FaceModels.EMBEDDING_MODEL, face.embedding(), face.photo()));
            if (result == WatchlistRepository.Outcome.OK) {
                Audit.record(q, caller.tenantId(), caller.username(), "subject_enrolled", Map.of("id", r.id(), "watchlistId", r.watchlistId(),
                        "legalBasis", r.legalBasis(), "expiresInDays", r.expiresInDays()));
            }
            return result;
        });
        return switch (outcome) {
            case OK -> Map.of("ok", true);
            case EXISTS -> throw new ApiException(HttpStatus.CONFLICT, "That reference is already enrolled");
            case NO_WATCHLIST -> throw new ApiException(HttpStatus.NOT_FOUND, "Unknown watchlist");
        };
    }

    /** Which of these people are in this picture of a video? Nothing from the picture is stored. */
    @PostMapping(path = "/api/subjects/find", consumes = MediaType.IMAGE_JPEG_VALUE)
    Map<String, List<VideoFinder.Face>> find(@AuthenticationPrincipal Caller caller, @RequestParam Set<String> id, @RequestBody byte[] picture) {
        if (id.isEmpty() || id.size() > MAX_WANTED || !id.stream().allMatch(i -> i.matches(Limits.SUBJECT_ID))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid request: check \"id\"");
        }
        Map<String, float[]> wanted = db.tenant(caller.tenantId(), q -> {
            Map<String, float[]> faces = watchlists.faces(q, id, FaceModels.EMBEDDING_MODEL);
            // Said aloud: silently looking for fewer people than asked would be worse than stopping.
            id.stream().filter(i -> !faces.containsKey(i)).findFirst().ifPresent(i -> {
                throw new ApiException(HttpStatus.NOT_FOUND, i + " is not on a watchlist");
            });
            id.forEach(i -> noteOnce(q, caller, "video_searched", i));
            return faces;
        });
        return Map.of("faces", finder.find(picture, wanted));
    }

    /** The enrolled face, so that whoever is searching can compare for themselves. */
    @GetMapping("/api/subjects/{id}/photo")
    ResponseEntity<byte[]> photo(@AuthenticationPrincipal Caller caller, @PathVariable String id) {
        byte[] photo = db.tenant(caller.tenantId(), q -> {
            byte[] found = sightings.referencePhoto(q, id).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "No photo on file"));
            noteOnce(q, caller, "subject_viewed", id);
            return found;
        });
        return ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG).body(photo);
    }

    private void noteOnce(JdbcClient q, Caller caller, String action, String id) {
        if (!notes.tryRemove(action + "/" + caller.tenantId() + "/" + caller.username() + "/" + id)) return;
        Audit.record(q, caller.tenantId(), caller.username(), action, Map.of("id", id));
    }

    /** Also erases the person's sightings and their pictures. */
    @DeleteMapping("/api/subjects/{id}")
    Map<String, Boolean> delete(@AuthenticationPrincipal Caller caller, @PathVariable String id) {
        if (!id.matches(Limits.SUBJECT_ID)) throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid request: check \"id\"");
        db.inTenant(caller.tenantId(), q -> {
            if (!watchlists.delete(q, id)) throw new ApiException(HttpStatus.NOT_FOUND, "Unknown subject");
            Audit.record(q, caller.tenantId(), caller.username(), "subject_deleted", Map.of("id", id));
        });
        return Map.of("ok", true);
    }
}
