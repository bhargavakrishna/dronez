package com.dronez.common.event;

import com.dronez.common.Json;
import com.dronez.common.model.DeviceMessage;

import java.nio.ByteBuffer;

/** One camera picture on its way to a face worker, with where the drone was when it was taken. */
public record FaceSample(long at, DeviceMessage.Telemetry telemetry, byte[] jpeg) {

    private record Header(long at, DeviceMessage.Telemetry telemetry) {}

    /** Header length, JSON header, then the picture as it came: no Base64 overhead. */
    public byte[] encode() {
        byte[] header = Json.bytes(new Header(at, telemetry));
        return ByteBuffer.allocate(4 + header.length + jpeg.length).putInt(header.length).put(header).put(jpeg).array();
    }

    public static FaceSample decode(byte[] bytes) {
        ByteBuffer in = ByteBuffer.wrap(bytes);
        byte[] header = new byte[in.getInt()];
        in.get(header);
        byte[] jpeg = new byte[in.remaining()];
        in.get(jpeg);
        Header h = Json.read(header, Header.class);
        return new FaceSample(h.at(), h.telemetry(), jpeg);
    }
}
