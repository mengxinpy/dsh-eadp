import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const bundled = fileURLToPath(new URL('../contracts/', import.meta.url))

function contractFiles(directory) {
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith('.resource.yaml'))
      .map(entry => [entry.name, join(directory, entry.name)])
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

export function createContractSync(configDir, localConfigDir) {
  const target = join(configDir, 'contracts')
  const local = join(localConfigDir, 'contracts')
  const installed = new Map()
  return () => {
    // The CLI only loads regular files directly in its config's contracts directory.
    const files = new Map([...contractFiles(bundled), ...contractFiles(local)])
    mkdirSync(target, { recursive: true, mode: 0o700 })
    for (const [name, path] of files) {
      const content = readFileSync(path)
      if (installed.get(name)?.equals(content)) continue
      const staging = join(target, name + '.staging')
      writeFileSync(staging, content, { mode: 0o600 })
      renameSync(staging, join(target, name))
      installed.set(name, content)
    }
    for (const name of installed.keys()) {
      if (files.has(name)) continue
      rmSync(join(target, name), { force: true })
      installed.delete(name)
    }
  }
}
