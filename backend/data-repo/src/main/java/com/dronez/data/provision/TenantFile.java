package com.dronez.data.provision;

import com.dronez.common.model.Limits;
import com.dronez.common.model.OperatorRole;
import com.dronez.data.auth.Passwords;
import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;

/** One organisation, described as a file: reviewable, repeatable, and never exposed as a web API. */
public record TenantFile(
        @NotNull @Pattern(regexp = Limits.ID) String id,
        @NotNull @Size(min = 1, max = 80) String name,
        Boolean aiAssist,
        @Min(1) @Max(365) Integer sightingRetentionDays,
        @Min(1) @Max(365) Integer trackRetentionDays,
        List<@NotNull @Valid WatchlistEntry> watchlists,
        @NotNull List<@NotNull @Valid SiteEntry> sites,
        List<@NotNull @Valid Center> commandCenters,
        @NotNull List<@NotNull @Valid User> users) {

    public TenantFile {
        aiAssist = aiAssist != null && aiAssist;
        sightingRetentionDays = sightingRetentionDays == null ? 30 : sightingRetentionDays;
        trackRetentionDays = trackRetentionDays == null ? 30 : trackRetentionDays;
        watchlists = watchlists == null ? List.of() : watchlists;
        commandCenters = commandCenters == null ? List.of() : commandCenters;
    }

    public record WatchlistEntry(
            @NotNull @Pattern(regexp = Limits.ID) String id,
            @NotNull @Size(max = 32) @Pattern(regexp = Limits.SAFE_TEXT) String name) {}

    public record MissionEntry(@NotNull @Pattern(regexp = Limits.ID) String kind, @NotNull @Size(min = 1, max = 60) String label) {}

    public record SiteEntry(
            @NotNull @Pattern(regexp = Limits.ID) String id,
            @NotNull @Size(min = 1, max = 80) String name,
            @Size(max = 240) String description,
            @NotNull @Valid MissionEntry mission,
            @NotNull @DecimalMin("-85") @DecimalMax("85") Double lat,
            @NotNull @DecimalMin("-180") @DecimalMax("180") Double lon,
            @Min(50) @Max(50_000) Integer geofenceM,
            Boolean faceRecognition,
            List<@NotNull @Pattern(regexp = Limits.ID) String> watchlists,
            List<@NotNull @Pattern(regexp = Limits.DRONE_ID) String> drones) {

        public SiteEntry {
            description = description == null ? "" : description;
            geofenceM = geofenceM == null ? 2000 : geofenceM;
            faceRecognition = faceRecognition != null && faceRecognition;
            watchlists = watchlists == null ? List.of() : watchlists;
            drones = drones == null ? List.of() : drones;
        }
    }

    public record Center(
            @NotNull @Pattern(regexp = Limits.ID) String id,
            @NotNull @Size(min = 1, max = 80) String name,
            @NotNull List<@NotNull @Pattern(regexp = Limits.ID) String> sites) {}

    /** Leave {@code commandCenter} out for staff who may see every site. */
    public record User(
            @NotNull @Pattern(regexp = "[a-z0-9._-]{2,64}") String username,
            @NotNull @Size(min = 1, max = 80) String displayName,
            @NotNull OperatorRole role,
            @NotNull @Pattern(regexp = Passwords.PATTERN) String passwordHash,
            @Pattern(regexp = Limits.ID) String commandCenter,
            Boolean disabled) {

        public User {
            disabled = disabled != null && disabled;
        }

        @JsonIgnore
        @AssertTrue(message = "An admin manages the whole organisation and cannot belong to one command centre")
        public boolean isAdminOrganisationWide() {
            return role != OperatorRole.ADMIN || commandCenter == null;
        }
    }
}
