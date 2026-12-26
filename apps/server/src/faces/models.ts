import { fileURLToPath } from 'node:url'

export const MODELS_BASE_URL = 'https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models'

/** Both allow commercial use. Pinned by checksum so a changed upstream file is never loaded. */
export const FACE_MODELS = {
  detector: {
    file: 'face_detection_yunet_2023mar.onnx',
    path: 'face_detection_yunet/face_detection_yunet_2023mar.onnx',
    sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
    license: 'MIT',
  },
  embedder: {
    file: 'face_recognition_sface_2021dec.onnx',
    path: 'face_recognition_sface/face_recognition_sface_2021dec.onnx',
    sha256: '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79',
    license: 'Apache-2.0',
  },
} as const

/** Stored with every embedding: vectors from different models must never be compared. */
export const EMBEDDING_MODEL = 'sface-2021dec'
export const EMBEDDING_DIM = 128

export const modelsDir = (): string =>
  process.env.SERVER_MODELS_DIR || fileURLToPath(new URL('../../models', import.meta.url))
