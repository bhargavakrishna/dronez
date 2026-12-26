package com.dronez.gateway.rest;

import com.dronez.data.auth.Caller;
import com.dronez.gateway.security.ApiException;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/** The video streams open on this node, and their limits. */
@Component
class VideoStreams {
    /** Two workstations with four cameras each. */
    private static final int MAX_PER_USER = 8;
    private static final int MAX_PER_TENANT = 60;
    private static final int MAX_OPEN = 200;
    private static final long RECHECK_MS = 5000;
    private static final byte[] END = new byte[0];

    private final List<Stream> open = new ArrayList<>();

    /** Opening one camera too many retires that operator's oldest stream. */
    synchronized Stream open(Caller caller) {
        List<Stream> tenant = open.stream().filter(s -> s.caller.tenantId().equals(caller.tenantId())).toList();
        List<Stream> own = tenant.stream().filter(s -> s.caller.username().equals(caller.username())).toList();
        if (own.size() >= MAX_PER_USER) {
            own.getFirst().retire();
        } else if (tenant.size() >= MAX_PER_TENANT || open.size() >= MAX_OPEN) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Too many video streams open");
        }
        Stream stream = new Stream(caller);
        open.add(stream);
        return stream;
    }

    /** Streams never end by themselves, and a shutdown waits for open requests. */
    @EventListener(ContextClosedEvent.class)
    synchronized void closeAll() {
        List.copyOf(open).forEach(Stream::retire);
    }

    private synchronized void remove(Stream s) {
        open.remove(s);
    }

    final class Stream implements AutoCloseable {
        private final Caller caller;
        /** Only the newest picture waits: a viewer on a slow link skips pictures and stays live. */
        private final ArrayBlockingQueue<byte[]> next = new ArrayBlockingQueue<>(1);
        private volatile boolean retired;

        private Stream(Caller caller) {
            this.caller = caller;
        }

        synchronized void offer(byte[] jpeg) {
            if (retired) return;
            next.clear();
            next.add(jpeg);
        }

        private synchronized void retire() {
            retired = true;
            next.clear();
            next.add(END);
            VideoStreams.this.remove(this);
        }

        void run(HttpServletResponse response, BooleanSupplier stillAllowed) throws IOException {
            response.setContentType("multipart/x-mixed-replace; boundary=frame");
            response.setHeader("Connection", "close");
            OutputStream out = response.getOutputStream();
            // Sends headers now, so the browser waits for the first picture instead of timing out.
            write(out, "--frame\r\n");
            long checkedAt = System.nanoTime();
            while (!retired) {
                byte[] jpeg = poll();
                if (jpeg == END) return;
                if (System.nanoTime() - checkedAt > TimeUnit.MILLISECONDS.toNanos(RECHECK_MS)) {
                    if (!stillAllowed.getAsBoolean()) return;
                    checkedAt = System.nanoTime();
                }
                // Without a picture, a harmless header line: it is how we notice that the viewer has left.
                if (jpeg == null) write(out, "X-Waiting: 1\r\n");
                else writePicture(out, jpeg);
            }
        }

        private byte[] poll() {
            try {
                return next.poll(RECHECK_MS, TimeUnit.MILLISECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return END;
            }
        }

        private static void writePicture(OutputStream out, byte[] jpeg) throws IOException {
            out.write(("Content-Type: image/jpeg\r\nContent-Length: " + jpeg.length + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            out.write(jpeg);
            write(out, "\r\n--frame\r\n");
        }

        private static void write(OutputStream out, String text) throws IOException {
            out.write(text.getBytes(StandardCharsets.US_ASCII));
            out.flush();
        }

        @Override
        public void close() {
            VideoStreams.this.remove(this);
        }
    }
}
