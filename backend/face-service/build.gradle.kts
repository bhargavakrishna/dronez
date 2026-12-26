dependencies {
    implementation(project(":data-repo"))
    implementation(project(":messaging"))
    implementation(project(":common-server"))
    implementation(project(":face-engine"))
    runtimeOnly("io.micrometer:micrometer-registry-prometheus")
    testImplementation("com.microsoft.onnxruntime:onnxruntime:1.32.0")
}
