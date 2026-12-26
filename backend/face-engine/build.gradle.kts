dependencies {
    api(project(":common"))
    implementation("com.microsoft.onnxruntime:onnxruntime:1.32.0")
    // Reads WebP, which Java cannot
    runtimeOnly("com.twelvemonkeys.imageio:imageio-webp:3.15.3")
    // Which way up a phone photo is
    implementation("com.drewnoakes:metadata-extractor:2.19.0")
}
