import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const dsh = resolve(root, process.env.EADP_DSH_SOURCE || '..')
const { name, version, description } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const corePackage = JSON.parse(await readFile(join(dsh, 'package.json'), 'utf8'))
if (!['dsh-eadp-manager', 'dsh-eadp'].includes(corePackage.name)) throw new Error('EADP_DSH_SOURCE 须指向 DSH EADP 的源码目录。')
const stage = join(root, 'dist', '.build-' + process.pid)
const release = join(root, 'dist', 'eadp-agent-' + version)
const plugin = join(stage, 'plugins', 'eadp')
const runtime = join(plugin, 'runtime')
const core = join(runtime, 'core')
const source = join(stage, 'source')

const writeJson = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n')
const mcp = { mcpServers: { eadp: {
  type: 'stdio', command: 'node', args: ['${PLUGIN_ROOT}/runtime/mcp.mjs', 'codex'],
} } }

async function collectLicenses(results) {
  const directories = new Set()
  for (const { metafile } of results) {
    for (const input of Object.keys(metafile.inputs)) {
      const path = input.match(/^(.*\bnode_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1]
      if (path) directories.add(join(root, path))
    }
  }
  const licenses = await Promise.all([...directories].sort().map(async directory => {
    const { name, version, license } = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'))
    const files = (await readdir(directory)).filter(file => /^(licen[sc]e|notice|copying)(\.|$)/i.test(file)).sort()
    const content = await Promise.all(files.map(file => readFile(join(directory, file), 'utf8')))
    return [name + ' ' + version + ' (' + license + ')', ...content].join('\n\n')
  }))
  await writeFile(join(plugin, 'THIRD-PARTY-NOTICES.txt'), licenses.join('\n\n' + '-'.repeat(72) + '\n\n'))
}

try {
  await mkdir(source, { recursive: true })
  await mkdir(core, { recursive: true })
  await Promise.all([
    ...['index.mjs', 'lib', 'contracts', 'icon.svg'].map(path => cp(join(dsh, path), join(core, path), { recursive: true })),
    ...['mcp.mjs', 'profile.mjs', 'broker.mjs', 'approval.mjs', 'panel.mjs', 'sidebar.mjs'].map(path => cp(join(root, 'src', path), join(source, path))),
    ...['panel.css', 'panel.html'].map(path => cp(join(root, 'src', path), join(runtime, path))),
    mkdir(join(stage, '.agents', 'plugins'), { recursive: true }),
    mkdir(join(plugin, '.codex-plugin'), { recursive: true }),
  ])
  await cp(join(dsh, 'client'), join(source, 'core', 'client'), { recursive: true })
  const node = {
    bundle: true, platform: 'node', format: 'esm', target: 'node22', absWorkingDir: root, metafile: true,
    external: ['./core/index.mjs', './core/lib/result-view.mjs', './core/lib/commands.mjs'], logLevel: 'warning',
    banner: { js: 'import {createRequire as localRequire} from "node:module"; const require = localRequire(import.meta.url);' },
  }
  const [nodeBuild, panelBuild] = await Promise.all([
    build({ ...node, entryPoints: [join(source, 'mcp.mjs'), join(source, 'broker.mjs')], outdir: runtime, outExtension: { '.js': '.mjs' } }),
    build({ absWorkingDir: root, entryPoints: [join(source, 'panel.mjs')], bundle: true, platform: 'browser', format: 'esm',
      target: 'es2022', minify: true, metafile: true, define: { 'process.env.NODE_ENV': '"production"' }, outfile: join(runtime, 'panel.js') }),
    writeJson(join(plugin, 'plugin.json'), { $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
      name, version, description, extensions: { 'com.openai': { interface: { displayName: name } } } }),
    writeJson(join(plugin, 'mcp.json'), { $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json', ...mcp }),
    writeJson(join(plugin, '.codex-plugin', 'plugin.json'), { name, version, description, mcpServers: './.mcp.json',
      interface: { displayName: name } }),
    writeJson(join(plugin, '.mcp.json'), { mcpServers: { eadp: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/runtime/mcp.mjs', 'codex'] } } }),
    writeJson(join(stage, '.agents', 'plugins', 'marketplace.json'), { name: 'eadp-internal', plugins: [{ name,
      source: { source: 'local', path: './plugins/eadp' }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity' }] }),
    writeJson(join(stage, 'versions.json'), { eadpAgent: version, dshEadpCore: corePackage.version }),
    cp(join(root, 'README.md'), join(stage, 'README.md')),
    cp(join(root, 'scripts', 'setup.mjs'), join(stage, 'setup.mjs')),
  ])
  await collectLicenses([nodeBuild, panelBuild])
  await rm(source, { recursive: true })
  await rm(release, { recursive: true, force: true })
  await rename(stage, release)
  console.log(release)
} finally {
  await rm(stage, { recursive: true, force: true })
}
