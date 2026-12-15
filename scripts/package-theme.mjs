// Packages `dist/`, `komari-theme.json`, and the preview image into `release/<short>-<version>.zip`.
import { createWriteStream, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { ZipArchive } from 'archiver'

const root = resolve(import.meta.dirname, '..')
const manifest = JSON.parse(readFileSync(resolve(root, 'komari-theme.json'), 'utf8'))
if (!existsSync(resolve(root, 'dist/index.html'))) {
  console.error('dist/index.html not found, run `npm run build` first')
  process.exit(1)
}

mkdirSync(resolve(root, 'release'), { recursive: true })
const target = resolve(root, 'release', `${manifest.short}-${manifest.version}.zip`)
const output = createWriteStream(target)
const zip = new ZipArchive({ zlib: { level: 9 } })

// Await stream pipeline completion alongside `finalize()` so archive or write errors surface cleanly.
zip.on('warning', (err) => console.warn(err))
const written = pipeline(zip, output)
zip.file(resolve(root, 'komari-theme.json'), { name: 'komari-theme.json' })
if (manifest.preview && existsSync(resolve(root, manifest.preview))) {
  zip.file(resolve(root, manifest.preview), { name: manifest.preview })
}
zip.directory(resolve(root, 'dist'), 'dist')
await Promise.all([zip.finalize(), written])
console.log(`packed ${target} (${zip.pointer()} bytes)`)
