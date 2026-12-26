package com.dronez.common;

import static org.assertj.core.api.Assertions.assertThat;

import com.dronez.common.event.DroneRef;
import com.dronez.common.event.FaceSample;
import com.dronez.common.limit.TokenBucket;
import com.dronez.common.model.Command;
import com.dronez.common.model.DeviceMessage;
import com.dronez.common.model.Gimbal;
import com.dronez.common.model.Severity;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class CommonTest {
    private static final String TELEMETRY = """
            {"type":"telemetry","position":{"lat":17.4,"lon":78.3,"alt":30},"speedMps":4,"headingDeg":-90,"battery":80,
             "gpsErrorM":1,"role":"active"%s}""";

    @Test
    void fillsInWhatADroneMayLeaveOut() {
        var t = (DeviceMessage.Telemetry) Messages.parse(TELEMETRY.formatted(""), DeviceMessage.class).orElseThrow();
        assertThat(t.gimbal()).isEqualTo(Gimbal.STRAIGHT_DOWN);
        assertThat(t.hfovDeg()).isEqualTo(70);
        assertThat(t.intent()).isEmpty();
        assertThat(t.motorHealth()).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "", "null", "[]", "not json", "{}", "{\"type\":\"nonsense\"}",
        "{\"type\":\"telemetry\",\"position\":{\"lat\":999,\"lon\":0,\"alt\":0}}",
        "{\"type\":\"detections\",\"timeS\":1,\"detections\":[null]}",
        "{\"type\":\"ack\",\"id\":\"\"}"})
    void refusesBadDroneMessages(String json) {
        assertThat(Messages.parse(json, DeviceMessage.class)).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {",\"motorHealth\":2", ",\"hfovDeg\":1e999", ",\"gimbal\":{\"pitchDeg\":5,\"yawOffsetDeg\":0}", ",\"intent\":[null]"})
    void refusesTelemetryOutOfRange(String extra) {
        assertThat(Messages.parse(TELEMETRY.formatted(extra), DeviceMessage.class)).isEmpty();
    }

    @Test
    void refusesMarkupInWhatADroneCallsThings() {
        String detection = """
                {"type":"detections","timeS":1,"detections":[{"id":"a","label":"%s","sensor":"eo","severity":"info","confidence":1,
                 "observers":[],"corroboration":"single","confirmedBy":[],"status":"tracking","firstSeenS":0,"lastSeenS":1,
                 "attributes":{"speed":%s}}]}""";
        assertThat(Messages.parse(detection.formatted("person", "3"), DeviceMessage.class)).isPresent();
        assertThat(Messages.parse(detection.formatted("<b>", "3"), DeviceMessage.class)).isEmpty();
        assertThat(Messages.parse(detection.formatted("person", "\"<b>\""), DeviceMessage.class)).isEmpty();
        assertThat(Messages.parse(detection.formatted("person", "{}"), DeviceMessage.class)).isEmpty();
    }

    @Test
    void readsAndWritesCommandsInTheConsolesShape() {
        Command home = Messages.parse("{\"type\":\"return_to_base\",\"droneId\":\"UAV-01\"}", Command.class).orElseThrow();
        assertThat(home).isEqualTo(new Command.ReturnToBase("UAV-01"));
        assertThat(Json.text(home)).isEqualTo("{\"type\":\"return_to_base\",\"droneId\":\"UAV-01\"}");
        assertThat(Json.text(new Command.SetGimbal(null, Gimbal.STRAIGHT_DOWN))).doesNotContain("droneId");
        assertThat(Messages.parse("{\"type\":\"move_to\",\"position\":{\"lat\":1,\"lon\":1,\"alt\":5}}", Command.class)).isEmpty();
        assertThat(Json.text(Severity.CRITICAL)).isEqualTo("\"critical\"");
    }

    @Test
    void carriesAPictureWithItsTelemetryUnchanged() {
        var t = (DeviceMessage.Telemetry) Messages.parse(TELEMETRY.formatted(""), DeviceMessage.class).orElseThrow();
        byte[] jpeg = {(byte) 0xff, (byte) 0xd8, 0, (byte) 0x80};
        FaceSample back = FaceSample.decode(new FaceSample(5, t, jpeg).encode());
        assertThat(back.jpeg()).isEqualTo(jpeg);
        assertThat(back.telemetry()).isEqualTo(t);
        DroneRef ref = new DroneRef("demo", "site", "UAV-01", 3);
        assertThat(DroneRef.parse(ref.key())).isEqualTo(ref);
    }

    @Test
    void believesOnlyTheAddressOurOwnProxiesAdded() {
        assertThat(ClientAddress.of("10.0.0.1", "6.6.6.6", 0)).isEqualTo("10.0.0.1");
        assertThat(ClientAddress.of("10.0.0.1", "6.6.6.6, 5.5.5.5", 1)).isEqualTo("5.5.5.5");
        assertThat(ClientAddress.of("10.0.0.1", "6.6.6.6, 5.5.5.5, 4.4.4.4", 2)).isEqualTo("5.5.5.5");
        assertThat(ClientAddress.of("10.0.0.1", "5.5.5.5", 2)).isEqualTo("5.5.5.5");
        assertThat(ClientAddress.of("2001:db8:1:2::1", null, 0)).isEqualTo(ClientAddress.of("2001:db8:1:2:ffff::9", null, 0))
                .isNotEqualTo(ClientAddress.of("2001:db8:1:3::1", null, 0));
        assertThat(ClientAddress.of("10.0.0.1", "not:an:address", 1)).isEqualTo("not:an:address");
        assertThat(ClientAddress.of("10.0.0.1", null, 1)).isEqualTo("10.0.0.1");
    }

    @Test
    void limitsBursts() {
        TokenBucket bucket = new TokenBucket(2, 0);
        assertThat(new boolean[] {bucket.tryRemove(), bucket.tryRemove(), bucket.tryRemove()}).containsExactly(true, true, false);
    }

    @Test
    void readsBearerTokens() {
        assertThat(Tokens.bearer("Bearer abc")).isEqualTo("abc");
        assertThat(Tokens.bearer("Bearer a b")).isNull();
        assertThat(Tokens.bearer("Basic abc")).isNull();
        assertThat(Tokens.bearer(null)).isNull();
        assertThat(Tokens.hash("a")).hasSize(64);
        assertThat(Tokens.create()).hasSize(43);
    }
}
