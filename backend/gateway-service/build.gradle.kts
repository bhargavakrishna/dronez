dependencies {
    implementation(project(":data-repo"))
    implementation(project(":messaging"))
    implementation(project(":common-server"))
    implementation(project(":face-engine"))
    implementation("org.springframework.boot:spring-boot-starter-security")
    runtimeOnly("io.micrometer:micrometer-registry-prometheus")
}
