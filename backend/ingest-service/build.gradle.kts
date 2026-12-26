dependencies {
    implementation(project(":data-repo"))
    implementation(project(":messaging"))
    implementation(project(":common-server"))
    runtimeOnly("io.micrometer:micrometer-registry-prometheus")
}
