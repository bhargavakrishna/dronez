package com.dronez.face;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/** Both allow commercial use. Pinned by checksum, so a changed file is never loaded. */
public enum FaceModels {
    DETECTOR("face_detection_yunet_2023mar.onnx", "face_detection_yunet",
            "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4", "MIT"),
    EMBEDDER("face_recognition_sface_2021dec.onnx", "face_recognition_sface",
            "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79", "Apache-2.0");

    /** Stored with every embedding: vectors from different models must never be compared. */
    public static final String EMBEDDING_MODEL = "sface-2021dec";
    public static final int EMBEDDING_DIM = 128;
    private static final String BASE = "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/";

    private final String file;
    private final String folder;
    private final String sha256;
    private final String license;

    FaceModels(String file, String folder, String sha256, String license) {
        this.file = file;
        this.folder = folder;
        this.sha256 = sha256;
        this.license = license;
    }

    public String license() {
        return license;
    }

    public String url() {
        return BASE + folder + "/" + file;
    }

    public Path in(Path dir) {
        return dir.resolve(file);
    }

    public boolean matches(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)).equals(sha256);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    byte[] load(Path dir) throws IOException {
        byte[] bytes = Files.readAllBytes(in(dir));
        if (!matches(bytes)) throw new IOException(file + " does not match its checksum: refusing to load it");
        return bytes;
    }

    public static boolean installed(Path dir) {
        return Files.exists(DETECTOR.in(dir)) && Files.exists(EMBEDDER.in(dir));
    }
}
