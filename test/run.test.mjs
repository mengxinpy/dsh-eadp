import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { resolveWindowsEadp, runEadp } from '../lib/run.mjs'

const runNode = (script, options = {}, args = []) =>
  runEadp(['-e', script, '--', ...args], { executable: process.execPath, ...options })

test('an npm-installed eadp CLI uses the DSH Node and the configured proxy', {
  skip: !process.allowedNodeEnvironmentFlags.has('--use-env-proxy'),
}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'eadp-proxy-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await mkdir(join(directory, 'dist'))
  await writeFile(join(directory, 'package.json'), JSON.stringify({
    name: 'eadp-cli', type: 'module', bin: { eadp: 'dist/bin.js' },
  }))
  const executable = join(directory, 'dist', 'bin.js')
  await writeFile(executable, [
    '#!/missing-node-runtime',
    "const response = await fetch('http://eadp-proxy-test.invalid/health')",
    'console.log(await response.text())',
  ].join('\n'), { mode: 0o755 })
  let requested
  const proxy = createServer((request, response) => {
    requested = request.url
    response.end('proxy reached')
  })
  proxy.on('connect', (request, socket) => {
    requested = request.url
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    socket.once('data', () => {
      socket.end('HTTP/1.1 200 OK\r\nContent-Length: 13\r\nConnection: close\r\n\r\nproxy reached')
    })
  })
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve))
  t.after(() => proxy.close())
  const result = await runEadp([], {
    executable, timeoutMs: 5000,
    env: { http_proxy: 'http://127.0.0.1:' + proxy.address().port, no_proxy: 'unrelated.test', NODE_USE_ENV_PROXY: '1' },
  })
  assert.deepEqual(result, { content: 'proxy reached', isError: false })
  assert.ok(['http://eadp-proxy-test.invalid/health', 'eadp-proxy-test.invalid:80'].includes(requested))
})

test('preserves argv boundaries and uses the supplied working directory', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'eadp runner '))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const args = ['--select', 'name=中文 A', '--data', '{"text":"$HOME; *"}']
  const result = await runNode('console.log(JSON.stringify([process.cwd(), process.argv.slice(1)]))', { cwd: dir }, args)
  assert.equal(result.isError, false)
  // macOS resolves /var to /private/var in process.cwd().
  assert.deepEqual(JSON.parse(result.content), [await realpath(dir), args])
})

test('retains structured stderr and exit status along with any stdout', async () => {
  const result = await runNode('console.log("plan"); console.error(JSON.stringify({code:"INVALID_ENV"})); process.exitCode = 3')
  assert.equal(result.isError, true)
  assert.match(result.content, /退出码 3/)
  assert.match(result.content, /plan/)
  assert.deepEqual(JSON.parse(result.content.split('\n').at(-1)), { code: 'INVALID_ENV' })
})

test('returns a diagnostic for a missing executable', async () => {
  const result = await runEadp([], { executable: join(tmpdir(), 'no-such-dir-eadp-runner', 'eadp') })
  assert.equal(result.isError, true)
  assert.match(result.content, /ENOENT/)
})

test('caps combined stdout and stderr and identifies incomplete results', async () => {
  const result = await runNode('process.stdout.write("12345"); process.stderr.write("12345")', { maxOutputBytes: 6 })
  assert.equal(result.isError, true)
  assert.match(result.content, /超过 6 字节/)
  assert.equal(result.content.split('stderr:\n')[1].length + result.content.split('\n')[1].length, 6)
})

test('reports timeout for an unresponsive CLI', async () => {
  const result = await runNode('process.on("SIGTERM", () => {}); setInterval(() => {}, 500)', { timeoutMs: 250 })
  assert.equal(result.isError, true)
  assert.match(result.content, /超时/)
})

test('supports cancellation before and after spawn', async () => {
  const controller = new AbortController()
  const running = runNode('setInterval(() => {}, 500)', { signal: controller.signal })
  controller.abort()
  assert.match((await running).content, /取消/)
  assert.deepEqual(await runEadp([], { signal: controller.signal }), { isError: true, content: 'EADP 调用已取消。' })
})

test('an absolute npm bin can find its adjacent node in a desktop process', { skip: process.platform === 'win32' }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'eadp-bin-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const exe = join(dir, 'eadp')
  await symlink(process.execPath, join(dir, 'node'))
  await writeFile(exe, '#!/usr/bin/env node\nconsole.log(process.env.PATH.split(":")[0])', { mode: 0o755 })
  assert.deepEqual(await runEadp([], { executable: exe }), { isError: false, content: dir })
})

test('Windows npm shims resolve to the package JavaScript entry across npm layouts', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'eadp Windows 用户 '))
  t.after(() => rm(dir, { recursive: true, force: true }))
  for (const [shimDirectory, modules] of [
    [join(dir, 'npm'), join(dir, 'npm', 'node_modules')],
    [join(dir, 'node_modules', '.bin'), join(dir, 'node_modules')],
  ]) {
    const root = join(modules, 'eadp-cli')
    const entry = join(root, 'dist', 'bin.js')
    const shim = join(shimDirectory, 'eadp.cmd')
    await mkdir(join(root, 'dist'), { recursive: true })
    await mkdir(shimDirectory, { recursive: true })
    await writeFile(shim, '@exit /b 73\n')
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'eadp-cli', bin: { eadp: 'dist/bin.js' } }))
    await writeFile(entry, 'console.log(JSON.stringify(process.argv.slice(2)))\n')
    assert.deepEqual(resolveWindowsEadp(shim, dir, {}), { entry: entry })
    assert.deepEqual(resolveWindowsEadp('eadp', dir, { Path: '"' + shimDirectory + '"' }), { entry: entry })
    if (process.platform === 'win32') {
      const args = ['name=复杂参数', 'literal & | > %C%']
      assert.deepEqual(await runEadp(args, { executable: shim }), { content: JSON.stringify(args), isError: false })
    }
  }
  assert.deepEqual(resolveWindowsEadp('eadp', dir, { AppData: dir }), {
    entry: join(dir, 'npm', 'node_modules', 'eadp-cli', 'dist', 'bin.js'),
  })
  assert.throws(() => resolveWindowsEadp(join(dir, 'missing.cmd'), dir, {}), /找不到 eadp-cli/)
})
