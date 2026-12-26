dependencies {
    api(project(":common"))
    api("org.springframework.boot:spring-boot-starter-jdbc")
    implementation("org.springframework.boot:spring-boot-starter-actuator")
    implementation("org.flywaydb:flyway-core")
    runtimeOnly("org.flywaydb:flyway-database-postgresql")
    implementation("org.postgresql:postgresql")
    // scrypt, in the same format the existing password records use
    implementation("org.bouncycastle:bcprov-jdk18on:1.82")
}
