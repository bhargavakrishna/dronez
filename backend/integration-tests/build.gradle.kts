dependencies {
    listOf("gateway-service", "ingest-service", "face-service", "common-server", "data-repo", "messaging", "face-engine")
        .forEach { testImplementation(project(":$it")) }
    testImplementation("org.testcontainers:testcontainers-postgresql:2.0.5")
}

tasks.test {
    // Each class of tests gets its own database, Redis and programs, so two can run side by side.
    maxParallelForks = 2
    forkEvery = 1
    systemProperty("dronez.backend", rootDir.path)
}
