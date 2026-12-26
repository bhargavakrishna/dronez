package com.dronez.it;

import com.dronez.common.Json;
import com.dronez.data.TenantDb;
import com.dronez.data.provision.DemoData;
import com.dronez.data.provision.Provisioner;
import com.dronez.face.FaceBox;
import com.dronez.face.FaceEngine;
import com.dronez.face.FaceModels;
import com.dronez.face.Pictures;
import com.dronez.face.Point;
import com.dronez.face.RgbImage;
import com.dronez.gateway.GatewayApplication;
import com.dronez.ingest.IngestApplication;
import com.dronez.recognition.FaceApplication;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.lifecycle.Startables;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;
import tools.jackson.databind.JsonNode;

/** A real PostgreSQL, a real Redis, and as many copies of each program as a test asks for. */
final class Cluster implements AutoCloseable {
    static final String ORIGIN = "http://localhost:5180";
    static final String PASSWORD = "dronez-demo-66b459";
    static final String SITE = "blr-perimeter";
    private static final String SECURITY = Stream.of("SecurityAutoConfiguration", "UserDetailsServiceAutoConfiguration",
                    "actuate.web.servlet.ManagementWebSecurityAutoConfiguration", "web.servlet.SecurityFilterAutoConfiguration",
                    "web.servlet.ServletWebSecurityAutoConfiguration")
            .map("org.springframework.boot.security.autoconfigure."::concat).collect(Collectors.joining(","));

    private final PostgreSQLContainer postgres = new PostgreSQLContainer(DockerImageName.parse("pgvector/pgvector:pg17").asCompatibleSubstituteFor("postgres"));
    private final GenericContainer<?> redis = new GenericContainer<>("redis:7.2").withExposedPorts(6379);
    private final List<ConfigurableApplicationContext> programs = new ArrayList<>();
    private final HttpClient http = HttpClient.newHttpClient();
    final String appUrl;
    final String adminUrl;

    Cluster() {
        Startables.deepStart(postgres, redis).join();
        JdbcClient.create(new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()))
                .sql("CREATE ROLE dronez_app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD 'app'").update();
        String at = "@" + postgres.getHost() + ":" + postgres.getMappedPort(5432) + "/" + postgres.getDatabaseName();
        adminUrl = "postgres://" + postgres.getUsername() + ":" + postgres.getPassword() + at;
        appUrl = "postgres://dronez_app:app" + at;
    }

    /** One running program. */
    record Node(ConfigurableApplicationContext context) {
        int port() {
            return Integer.parseInt(context.getEnvironment().getRequiredProperty("local.server.port"));
        }

        <T> T get(Class<T> type) {
            return context.getBean(type);
        }
    }

    Node gateway(String... settings) {
        return start(GatewayApplication.builder(), settings);
    }

    Node ingest(String... settings) {
        return start(withoutSecurity(IngestApplication.builder()), settings);
    }

    Node faces(String... settings) {
        return start(withoutSecurity(FaceApplication.builder()), settings);
    }

    /** Only the gateway ships Spring Security. Here all programs share one classpath, so it has to be kept out of the others. */
    static SpringApplicationBuilder withoutSecurity(SpringApplicationBuilder program) {
        return program.properties("spring.autoconfigure.exclude=" + SECURITY);
    }

    Node start(SpringApplicationBuilder program, String... settings) {
        Map<String, String> args = new LinkedHashMap<>();
        // A later setting replaces an earlier one. Spring itself would join the two with a comma.
        Stream.concat(Stream.of("--server.port=0", "--management.server.port=0",
                "--dronez.redis-url=redis://" + redis.getHost() + ":" + redis.getMappedPort(6379),
                "--dronez.database.url=" + appUrl, "--dronez.database.admin-url=" + adminUrl, "--dronez.database.pool-size=5",
                "--dronez.gateway.proxy-hops=1", "--dronez.ingest.proxy-hops=1", "--dronez.ingest.face-sample-ms=50",
                "--dronez.faces.models-dir=none", "--logging.level.root=warn", "--spring.main.banner-mode=off"), Arrays.stream(settings))
                .forEach(a -> args.put(a.substring(0, a.indexOf('=')), a));
        ConfigurableApplicationContext context = program.sources(FakeFaces.class).run(args.values().toArray(String[]::new));
        programs.add(context);
        return new Node(context);
    }

    void stop(Node node) {
        programs.remove(node.context());
        node.context().close();
    }

    /** Runs a redis-cli command and returns what it prints. */
    String redis(String... command) {
        try {
            return redis.execInContainer(Stream.concat(Stream.of("redis-cli"), Arrays.stream(command)).toArray(String[]::new)).getStdout();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    static void loadDemo(Node node) {
        DemoData.load(node.get(Provisioner.class));
    }

    @Override
    public void close() {
        programs.reversed().forEach(ConfigurableApplicationContext::close);
        redis.stop();
        postgres.stop();
    }

    /** Full-size pictures contain one face unless they are green; its identity is the picture's colour. */
    @Configuration(proxyBeanMethods = false)
    static class FakeFaces {
        @Bean
        @Primary
        FaceEngine fakeEngine() {
            return new FaceEngine() {
                @Override
                public List<FaceBox> detect(RgbImage image) {
                    if (image.width() != 640 || (image.data()[1] & 0xff) > 200) return List.of();
                    return List.of(new FaceBox(260, 160, 120, 140, 0.95, List.of(new Point(290, 210), new Point(350, 210),
                            new Point(320, 240), new Point(295, 270), new Point(345, 270))));
                }

                @Override
                public float[] embed(RgbImage image, List<Point> landmarks) {
                    float[] v = new float[FaceModels.EMBEDDING_DIM];
                    v[(image.data()[0] & 0xff) > (image.data()[2] & 0xff) ? 0 : 1] = 1;
                    return v;
                }
            };
        }
    }

    static byte[] picture(int r, int g, int b) {
        byte[] data = new byte[640 * 480 * 3];
        for (int i = 0; i < data.length; i += 3) {
            data[i] = (byte) r;
            data[i + 1] = (byte) g;
            data[i + 2] = (byte) b;
        }
        return Pictures.jpeg(new RgbImage(data, 640, 480), 0.9f);
    }

    record Reply(int status, HttpResponse<byte[]> raw) {
        JsonNode json() {
            return Json.MAPPER.readTree(raw.body());
        }

        String error() {
            return json().path("error").asString();
        }
    }

    Reply call(Node node, String method, String path, String token, Object body, String... headers) {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + node.port() + path)).timeout(Duration.ofSeconds(15))
                .method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofByteArray(Json.bytes(body)));
        if (body != null) request.header("Content-Type", "application/json");
        if (token != null) request.header("Authorization", "Bearer " + token);
        if (headers.length > 0) request.headers(headers);
        try {
            HttpResponse<byte[]> response = http.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
            return new Reply(response.statusCode(), response);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    Reply get(Node node, String path, String token) {
        return call(node, "GET", path, token, null);
    }

    Reply post(Node node, String path, String token, Object body) {
        return call(node, "POST", path, token, body);
    }

    String login(Node node, String tenant, String username) {
        Reply r = post(node, "/api/login", null, Map.of("tenant", tenant, "username", username, "password", PASSWORD));
        if (r.status() != 200) throw new IllegalStateException("Login failed: " + r.status() + " " + r.json());
        return r.json().get("token").asString();
    }

    static void sql(Node node, String statement) {
        node.get(TenantDb.class).inSystem(q -> q.sql(statement).update());
    }

    static <T> T until(String what, Supplier<T> read) {
        return until(what, 10_000, read);
    }

    /** Repeats until the answer is neither null nor false. */
    static <T> T until(String what, long ms, Supplier<T> read) {
        long deadline = System.currentTimeMillis() + ms;
        while (System.currentTimeMillis() < deadline) {
            T value = read.get();
            if (value != null && !Boolean.FALSE.equals(value)) return value;
            pause(20);
        }
        throw new AssertionError("Timed out waiting for " + what);
    }

    static void pause(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
