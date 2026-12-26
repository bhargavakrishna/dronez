package com.dronez.face;

import java.io.IOException;
import java.nio.file.Path;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class FaceEngineConfig {
    private static final Logger log = LoggerFactory.getLogger(FaceEngineConfig.class);

    /** No engine (null) when the models are not installed: everything else still works. Ask for it with ObjectProvider. */
    @Bean
    FaceEngine faceEngine(@Value("${dronez.faces.models-dir}") Path dir, @Value("${dronez.faces.threads-per-model:1}") int threads) throws IOException {
        if (!FaceModels.installed(dir)) {
            log.warn("Face recognition is off: models not found in {}. Run: provision-cli install-models", dir.toAbsolutePath());
            return null;
        }
        return new OnnxFaceEngine(dir, threads);
    }
}
