import org.springframework.boot.gradle.plugin.SpringBootPlugin
import org.springframework.boot.gradle.tasks.bundling.BootJar

plugins {
    java
    jacoco
    id("org.springframework.boot") version "4.1.4" apply false
}

repositories { mavenCentral() }

val services = setOf("gateway-service", "ingest-service", "face-service", "provision-cli")

subprojects {
    apply(plugin = "java-library")
    apply(plugin = "jacoco")

    group = "com.dronez"
    version = "0.1.0"

    java { toolchain { languageVersion = JavaLanguageVersion.of(21) } }

    dependencies {
        "api"(platform(SpringBootPlugin.BOM_COORDINATES))
        "testImplementation"("org.springframework.boot:spring-boot-starter-test")
        "testRuntimeOnly"("org.junit.platform:junit-platform-launcher")
    }

    tasks.withType<JavaCompile> {
        options.encoding = "UTF-8"
        options.compilerArgs.addAll(listOf("-parameters", "-Xlint:all,-processing,-serial,-classfile,-try", "-Werror"))
    }
    tasks.withType<Test> {
        useJUnitPlatform()
        testLogging { exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
    }

    if (name in services) {
        apply(plugin = "org.springframework.boot")
        tasks.named<BootJar>("bootJar") { archiveFileName = "${project.name}.jar" }
    }
}

// Coverage of the whole backend by all tests together: ./gradlew coverage
val measured = subprojects.filter { it.name != "integration-tests" }
fun JacocoReportBase.wholeBackend() {
    dependsOn(subprojects.map { "${it.path}:test" })
    executionData(fileTree(rootDir) { include("*/build/jacoco/*.exec") })
    classDirectories.from(measured.map { it.layout.buildDirectory.dir("classes/java/main") })
    sourceDirectories.from(measured.map { it.file("src/main/java") })
}
val coverageReport = tasks.register<JacocoReport>("coverageReport") {
    wholeBackend()
    reports { csv.required = true }
}
tasks.register<JacocoCoverageVerification>("coverage") {
    wholeBackend()
    dependsOn(coverageReport)
    violationRules { rule { limit { counter = "LINE"; minimum = "0.80".toBigDecimal() } } }
}
