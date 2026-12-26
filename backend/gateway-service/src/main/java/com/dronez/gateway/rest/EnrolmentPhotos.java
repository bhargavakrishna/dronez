package com.dronez.gateway.rest;

import com.dronez.face.FaceBox;
import com.dronez.face.FaceCrops;
import com.dronez.face.FaceEngine;
import com.dronez.face.Pictures;
import com.dronez.face.RgbImage;
import com.dronez.gateway.security.ApiException;
import java.util.Base64;
import java.util.List;
import java.util.concurrent.Semaphore;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/** Accepts a photo only when it shows exactly one clear face, and says what is wrong otherwise. */
@Component
class EnrolmentPhotos {
    private static final int MAX_SIDE = 1920;
    private static final double MIN_FACE_PX = 80;

    private final FaceEngine engine;
    /** Large photos take memory and processor time, so only a few are read at once. */
    private final Semaphore turns = new Semaphore(2, true);

    EnrolmentPhotos(ObjectProvider<FaceEngine> engine) {
        this.engine = engine.getIfAvailable();
    }

    /** @param photo only the face: the rest of the picture, and its metadata, are not kept */
    record Face(float[] embedding, byte[] photo) {}

    Face read(String base64) {
        if (engine == null) throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Face recognition is not installed on this server");
        turns.acquireUninterruptibly();
        try {
            RgbImage image = decode(base64);
            List<FaceBox> faces = engine.detect(image);
            if (faces.isEmpty()) throw unusable("No face found. Use a clear, front-facing photo.");
            if (faces.size() > 1) throw unusable("More than one face found. Crop the photo to one person.");
            FaceBox face = faces.getFirst();
            if (face.longestSide() < MIN_FACE_PX) throw unusable("The face is too small. Use a closer photo.");
            return new Face(engine.embed(image, face.landmarks()), FaceCrops.enrolmentPhoto(image, face));
        } finally {
            turns.release();
        }
    }

    private static RgbImage decode(String base64) {
        byte[] file;
        try {
            file = Base64.getDecoder().decode(base64);
        } catch (IllegalArgumentException e) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid request: check \"photo\"");
        }
        try {
            return Pictures.decode(file, MAX_SIDE, Pictures.PHOTO_PIXELS);
        } catch (Pictures.UnreadableException e) {
            throw unusable("That file is not a readable JPEG, PNG or WebP photo");
        }
    }

    private static ApiException unusable(String message) {
        return new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, message);
    }
}
