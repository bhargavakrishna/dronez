package com.dronez.provision;

import com.dronez.common.Json;
import com.dronez.common.Messages;
import com.dronez.data.auth.Passwords;
import com.dronez.data.provision.Provisioner;
import com.dronez.data.provision.TenantFile;
import com.dronez.face.FaceModels;
import java.io.IOException;
import java.io.PrintStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.function.Consumer;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.builder.SpringApplicationBuilder;

/**
 * Sets up organisations and drone keys. Deliberately not a web API.
 *
 * <pre>
 * apply tenant.json                 create or update an organisation
 * drone-key [tenant] [drone]        print a new drone key, once
 * revoke-drone [tenant] [drone]
 * hash-password                     password on standard input
 * install-models [folder]           download and check the two face models
 * </pre>
 */
@SpringBootApplication(scanBasePackages = "com.dronez.data")
public class ProvisionCli {
    private static final String USAGE = "Usage: apply <file> | drone-key <tenant> <drone> | revoke-drone <tenant> <drone> | hash-password | install-models <folder>";
    private static final int MIN_PASSWORD = 12;

    public static void main(String[] args) {
        try {
            run(args, System.out);
        } catch (IOException | RuntimeException e) {
            System.err.println(e.getMessage());
            System.exit(1);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    static void run(String[] args, PrintStream out) throws IOException, InterruptedException {
        String command = args.length == 0 ? "" : args[0];
        switch (command + "/" + (args.length - 1)) {
            case "hash-password/0" -> out.println(hashPassword(new String(System.in.readAllBytes(), StandardCharsets.UTF_8)));
            case "install-models/1" -> installModels(Path.of(args[1]), out);
            case "apply/1" -> {
                TenantFile file = Messages.check(Json.read(Files.readString(Path.of(args[1])), TenantFile.class));
                Provisioner.refuseDemoSecrets(file);
                withDatabase(p -> p.apply(file));
                out.println("Applied");
            }
            case "drone-key/2" -> {
                String key = Provisioner.newDeviceKey();
                withDatabase(p -> p.setDroneKey(args[1], args[2], key));
                out.println(key);
            }
            case "revoke-drone/2" -> {
                withDatabase(p -> p.setDroneKey(args[1], args[2], null));
                out.println("Revoked");
            }
            default -> throw new IllegalArgumentException(USAGE);
        }
    }

    static String hashPassword(String input) {
        String password = input.replaceFirst("\\r?\\n$", "");
        if (password.length() < MIN_PASSWORD) throw new IllegalArgumentException("Password must be at least " + MIN_PASSWORD + " characters");
        return Passwords.hash(password);
    }

    private static void withDatabase(Consumer<Provisioner> work) {
        try (var context = new SpringApplicationBuilder(ProvisionCli.class).web(WebApplicationType.NONE)
                .properties("spring.config.name=provision-cli").run()) {
            work.accept(context.getBean(Provisioner.class));
        }
    }

    private static void installModels(Path dir, PrintStream out) throws IOException, InterruptedException {
        Files.createDirectories(dir);
        HttpClient http = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NORMAL).build();
        for (FaceModels m : FaceModels.values()) {
            Path target = m.in(dir);
            if (Files.exists(target) && m.matches(Files.readAllBytes(target))) {
                out.println(target.getFileName() + ": already present");
                continue;
            }
            HttpResponse<byte[]> r = http.send(HttpRequest.newBuilder(URI.create(m.url())).timeout(Duration.ofMinutes(5)).build(),
                    HttpResponse.BodyHandlers.ofByteArray());
            if (r.statusCode() != 200) throw new IOException(target.getFileName() + ": download failed (HTTP " + r.statusCode() + ")");
            if (!m.matches(r.body())) throw new IOException(target.getFileName() + ": checksum mismatch, refusing to install it");
            Path part = dir.resolve(target.getFileName() + ".part");
            Files.write(part, r.body());
            Files.move(part, target, StandardCopyOption.REPLACE_EXISTING);
            out.println(target.getFileName() + ": installed (" + m.license() + ")");
        }
    }
}
