import { existsSync, readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import type { DeviceTelemetry, Sighting } from '@dronez/contract'
import sharp from 'sharp'
import { beforeAll, describe, expect, it } from 'vitest'
import { createFaceEngine, decodeImage, type FaceEngine } from './faces/engine'
import { EMBEDDING_DIM, FACE_MODELS, modelsDir } from './faces/models'
import { createFacePipeline } from './faces/pipeline'
import { loadConfig } from './config'
import { TELEMETRY } from './testing/harness'

const hasModels = Object.values(FACE_MODELS).every((m) => existsSync(`${modelsDir()}/${m.file}`))
const samples = fileURLToPath(new URL('../sample', import.meta.url))
const cosine = (a: readonly number[], b: readonly number[]): number => a.reduce((sum, v, i) => sum + v * b[i]!, 0)

/** The real models. Needs `npm run setup`; the photo test also needs `npm run dev:sample` to have run once. */
describe.runIf(hasModels)('real face models', () => {
  let engine: FaceEngine
  beforeAll(async () => {
    engine = await createFaceEngine(modelsDir())
  })

  it('find nobody in an empty picture, and give unit-length identity vectors', async () => {
    const blank = await decodeImage(await sharp({ create: { width: 320, height: 240, channels: 3, background: '#789' } }).png().toBuffer())
    expect(await engine.detect(blank)).toEqual([])
    const eyesNoseMouth = [[140, 100], [180, 100], [160, 125], [145, 145], [175, 145]].map(([x, y]) => ({ x: x!, y: y! }))
    const vector = await engine.embed(blank, eyesNoseMouth)
    expect(vector).toHaveLength(EMBEDDING_DIM)
    expect(cosine(vector, vector)).toBeCloseTo(1, 4)
  })

  it.runIf(existsSync(`${samples}/group.jpg`))('recognise the same person in another photo, not the people around them', async () => {
    const read = (name: string) => readFileSync(`${samples}/${name}.jpg`)
    const enrolled = await decodeImage(read('enrol'), 1920)
    const [face] = await engine.detect(enrolled)
    const reference = await engine.embed(enrolled, face!.landmarks)

    // Through the whole sample -> enhance -> match path, at the default settings.
    const matchesIn = async (name: string) => {
      const pipeline = createFacePipeline({
        engine, settings: { ...loadConfig({}).faces, sampleMs: 0 }, droneId: 'UAV-01', epoch: 1,
        search: async (v) => ({ subjectId: 'WL-1', list: 'Test', similarity: cosine(reference, v) }),
        record: async () => ({ id: 's', subjectId: 'WL-1', status: 'pending' }) as Sighting,
      })
      for (let i = 0; i < 3; i++) {
        pipeline.offer(read(name), TELEMETRY as DeviceTelemetry)
        await pipeline.idle()
        await sleep(2)
      }
      const faces = pipeline.detections()
      return { faces: faces.length, matches: faces.filter((d) => d.face?.status === 'match').length }
    }
    expect(await matchesIn('flight')).toEqual({ faces: 1, matches: 1 })
    const crew = await matchesIn('walkout')
    expect(crew.faces).toBeGreaterThan(5)
    expect(crew.matches).toBe(1)
  }, 60_000)
})
