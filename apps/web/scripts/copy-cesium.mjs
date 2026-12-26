// Copies Cesium's static runtime assets (web workers, widgets CSS, textures) into public/cesium
// so Vite serves them at CESIUM_BASE_URL. Runs automatically before `dev` and `build`.
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(dirname(require.resolve('cesium/package.json')), 'Build', 'Cesium')
const target = join(webRoot, 'public', 'cesium')

if (!existsSync(source)) {
  process.stderr.write(`Cesium build not found at ${source}. Run npm install first.\n`)
  process.exit(1)
}

mkdirSync(target, { recursive: true })
for (const dir of ['Workers', 'ThirdParty', 'Assets', 'Widgets']) {
  cpSync(join(source, dir), join(target, dir), { recursive: true })
}
process.stdout.write(`Copied Cesium assets to ${target}\n`)
