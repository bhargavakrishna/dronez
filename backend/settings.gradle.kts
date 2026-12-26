rootProject.name = "dronez-backend"

dependencyResolutionManagement {
    repositories { mavenCentral() }
}

// Shared libraries
include("common", "common-server", "messaging", "data-repo", "face-engine")
// Programs: each runs and scales on its own
include("gateway-service", "ingest-service", "face-service", "provision-cli")
include("integration-tests")
