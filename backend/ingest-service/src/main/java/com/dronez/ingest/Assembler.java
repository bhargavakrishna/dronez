package com.dronez.ingest;

import java.io.ByteArrayOutputStream;

/** Puts a message back together from its pieces, up to a limit. */
final class Assembler {
    private final int maxBytes;
    private ByteArrayOutputStream pieces = new ByteArrayOutputStream();

    Assembler(int maxBytes) {
        this.maxBytes = maxBytes;
    }

    /** False once the message is larger than allowed. */
    boolean add(byte[] piece) {
        if (pieces.size() + piece.length > maxBytes) return false;
        pieces.writeBytes(piece);
        return true;
    }

    byte[] take() {
        byte[] whole = pieces.toByteArray();
        pieces = new ByteArrayOutputStream();
        return whole;
    }
}
