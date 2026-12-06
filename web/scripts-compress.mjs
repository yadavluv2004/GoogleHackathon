import { readdir, readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'

const assets = new URL('./dist/assets/', import.meta.url)
for (const entry of await readdir(assets)) {
  if (!/\.(js|css)$/.test(entry)) continue
  await writeFile(new URL(entry + '.gz', assets), gzipSync(await readFile(new URL(entry, assets)), { level: 9 }))
}
