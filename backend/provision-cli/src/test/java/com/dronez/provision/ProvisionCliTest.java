package com.dronez.provision;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.dronez.common.Json;
import com.dronez.data.auth.Passwords;
import com.dronez.data.provision.DemoData;
import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ProvisionCliTest {
    private static void run(String... args) throws Exception {
        ProvisionCli.run(args, new PrintStream(new ByteArrayOutputStream()));
    }

    @Test
    void hashesPasswordsWithoutTheTrailingNewline() {
        assertThat(Passwords.verify("a long password", ProvisionCli.hashPassword("a long password\n"))).isTrue();
        assertThatThrownBy(() -> ProvisionCli.hashPassword("short\n")).hasMessageContaining("at least 12");
    }

    @Test
    void explainsItselfWhenCalledWrongly() {
        assertThatThrownBy(() -> run()).hasMessageStartingWith("Usage");
        assertThatThrownBy(() -> run("drone-key", "demo")).hasMessageStartingWith("Usage");
    }

    @Test
    void refusesOrganisationFilesThatAreInvalidOrUseDemoPasswords(@TempDir Path dir) throws Exception {
        Path invalid = Files.writeString(dir.resolve("bad.json"), "{\"id\":\"Not An Id\",\"name\":\"x\"}");
        assertThatThrownBy(() -> run("apply", invalid.toString())).hasMessageContaining("id");
        Path demo = Files.write(dir.resolve("demo.json"), Json.bytes(DemoData.DEMO));
        assertThatThrownBy(() -> run("apply", demo.toString())).hasMessageContaining("demo password");
    }
}
