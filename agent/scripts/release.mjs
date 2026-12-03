import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const folder = 'eadp-agent-' + version
const dist = join(root, 'dist')
const archive = join(dist, folder + '.zip')
await rm(archive, { force: true })
execFileSync('zip', ['-qr', basename(archive), folder], { cwd: dist })
const hash = createHash('sha256').update(await readFile(archive)).digest('hex')
await writeFile(archive + '.sha256', hash + '  ' + basename(archive) + '\n')
console.log(archive)
