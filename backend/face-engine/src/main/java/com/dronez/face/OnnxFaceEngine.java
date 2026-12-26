package com.dronez.face;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OnnxValue;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtException;
import ai.onnxruntime.OrtLoggingLevel;
import ai.onnxruntime.OrtSession;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** YuNet finds faces, SFace compares them. Both run on this machine's processor; no picture leaves it. */
public final class OnnxFaceEngine implements FaceEngine, AutoCloseable {
    private final OrtEnvironment environment = OrtEnvironment.getEnvironment();
    private final OrtSession detector;
    private final OrtSession embedder;

    public OnnxFaceEngine(Path modelsDir, int threads) throws IOException {
        try (OrtSession.SessionOptions options = new OrtSession.SessionOptions()) {
            options.setIntraOpNumThreads(threads);
            options.setSessionLogLevel(OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR);
            detector = environment.createSession(FaceModels.DETECTOR.load(modelsDir), options);
            embedder = environment.createSession(FaceModels.EMBEDDER.load(modelsDir), options);
        } catch (OrtException e) {
            throw new IOException("Face models could not be loaded", e);
        }
    }

    @Override
    public List<FaceBox> detect(RgbImage image) {
        double scale = Math.min((double) YuNet.SIZE / image.width(), (double) YuNet.SIZE / image.height());
        RgbImage boxed = Resampler.resize(image, Pictures.scaled(image.width(), scale), Pictures.scaled(image.height(), scale))
                .pad(YuNet.SIZE, YuNet.SIZE);
        Map<String, float[]> outputs = run(detector, boxed);
        return YuNet.decode(name -> {
            float[] data = outputs.get(name);
            if (data == null) throw new IllegalStateException("Face detector output " + name + " is missing");
            return data;
        }, scale);
    }

    @Override
    public float[] embed(RgbImage image, List<Point> landmarks) {
        float[] out = run(embedder, Alignment.align(image, landmarks)).values().iterator().next();
        if (out.length != FaceModels.EMBEDDING_DIM) throw new IllegalStateException("Face embedder returned an unexpected shape");
        return FaceEngine.normalise(out);
    }

    private Map<String, float[]> run(OrtSession session, RgbImage image) {
        long[] shape = {1, 3, image.height(), image.width()};
        try (OnnxTensor input = OnnxTensor.createTensor(environment, toBgrPlanar(image), shape);
             OrtSession.Result result = session.run(Map.of(session.getInputNames().iterator().next(), input))) {
            Map<String, float[]> outputs = new HashMap<>();
            for (Map.Entry<String, OnnxValue> entry : result) {
                FloatBuffer buffer = ((OnnxTensor) entry.getValue()).getFloatBuffer();
                float[] values = new float[buffer.remaining()];
                buffer.get(values);
                outputs.put(entry.getKey(), values);
            }
            return outputs;
        } catch (OrtException e) {
            throw new IllegalStateException("Face model failed", e);
        }
    }

    /** Both models take all blue, then all green, then all red values, 0-255. */
    private static FloatBuffer toBgrPlanar(RgbImage image) {
        int n = image.width() * image.height();
        float[] planar = new float[n * 3];
        byte[] rgb = image.data();
        for (int i = 0; i < n; i++) {
            planar[i] = rgb[i * 3 + 2] & 0xff;
            planar[n + i] = rgb[i * 3 + 1] & 0xff;
            planar[2 * n + i] = rgb[i * 3] & 0xff;
        }
        return ByteBuffer.allocateDirect(planar.length * Float.BYTES).order(ByteOrder.nativeOrder()).asFloatBuffer().put(planar).flip();
    }

    @Override
    public void close() throws OrtException {
        detector.close();
        embedder.close();
    }
}
