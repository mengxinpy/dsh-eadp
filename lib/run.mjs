import { spawn } from 'node:child_process'
import { accessSync, constants, existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const failure = (content) => ({ content, isError: true })

function findNpmEntry(executable, cwd, path) {
  const candidates = isAbsolute(executable) || executable.includes('/')
    ? [resolve(cwd ?? process.cwd(), executable)]
    : (path ?? '').split(delimiter).map(directory => resolve(cwd ?? process.cwd(), directory, executable))
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK)
    } catch {
      continue
    }
    try {
      const entry = realpathSync(candidate)
      if (!entry.endsWith('/dist/bin.js')) return
      const root = dirname(dirname(entry))
      const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
      if (manifest.name === 'eadp-cli' && resolve(root, manifest.bin.eadp) === entry) return entry
    } catch {
      return
    }
    return
  }
}

function windowsEnv(env, name) {
  return env[name] ?? env[Object.keys(env).find(key => key.toUpperCase() === name)]
}

function npmEntry(root) {
  try {
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    if (manifest.name !== 'eadp-cli' || typeof manifest.bin?.eadp !== 'string') return
    const entry = resolve(root, manifest.bin.eadp)
    const relativePath = relative(root, entry)
    if (isAbsolute(relativePath) || relativePath.startsWith('..' + sep) || !/\.[cm]?js$/i.test(entry)) return
    accessSync(entry, constants.R_OK)
    return entry
  } catch {}
}

export function resolveWindowsEadp(executable, cwd, env) {
  const absolute = isAbsolute(executable)
  if (absolute && /\.[cm]?js$/i.test(executable)) return { entry: executable }
  const shim = /\.(?:cmd|bat|ps1)$/i.test(executable)
  if (absolute && !shim) return { executable }
  const appData = windowsEnv(env, 'APPDATA')
  const directories = absolute ? [dirname(executable)] : [
    ...(windowsEnv(env, 'PATH') ?? '').split(';').filter(Boolean),
    appData && join(appData, 'npm'),
  ].filter(Boolean)
  for (const directory of new Set(directories)) {
    const dir = resolve(cwd ?? process.cwd(), directory.replace(/^"(.*)"$/, '$1'))
    const native = join(dir, 'eadp.exe')
    if (!absolute && existsSync(native)) return { executable: native }
    if (!existsSync(absolute ? executable : join(dir, 'eadp.cmd'))) continue
    // npm puts global shims next to node_modules and project shims in node_modules/.bin.
    const modules = basename(dir) === '.bin' ? dirname(dir) : join(dir, 'node_modules')
    const entry = npmEntry(join(modules, 'eadp-cli'))
    if (entry) return { entry }
  }
  throw new Error('找不到 eadp-cli 的 Windows 入口。请安装 eadp-cli，或设置 EADP_EXECUTABLE 指向 eadp.exe 或 CLI 的 JavaScript 入口。')
}

function resolveInvocation(executable, args, env, cwd) {
  const useProxy = env.NODE_USE_ENV_PROXY !== '0' && process.allowedNodeEnvironmentFlags.has('--use-env-proxy') &&
    [env.https_proxy, env.HTTPS_PROXY, env.http_proxy, env.HTTP_PROXY].some(Boolean)
  const resolved = process.platform === 'win32' ? resolveWindowsEadp(executable, cwd, env)
    : { executable, entry: useProxy ? findNpmEntry(executable, cwd, env.PATH) : undefined }
  if (!resolved.entry) return { executable: resolved.executable, args }
  if (useProxy) {
    env.NODE_USE_ENV_PROXY ??= '1'
    // The local DSH transport and local EADP test servers should stay on loopback.
    env.no_proxy = [env.no_proxy ?? env.NO_PROXY, '127.0.0.1', 'localhost', '[::1]'].filter(Boolean).join(',')
  }
  // npm's shebang can pick an older Node without proxy support. Use the DSH host's Node.
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'
  return {
    executable: process.execPath,
    args: [...(useProxy ? ['--disable-warning=UNDICI-EHPA'] : []), resolved.entry, ...args],
  }
}

export async function runEadp(args, {
  executable = 'eadp',
  cwd,
  env: extraEnv,
  signal,
  timeoutMs = 120_000,
  maxOutputBytes = 65_536,
} = {}) {
  if (signal?.aborted) return failure('EADP 调用已取消。')
  if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string' || arg.includes('\0'))) {
    return failure('EADP 参数必须是有效的字符串数组。')
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647 ||
      !Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1) {
    return failure('EADP 进程时限或输出上限无效。')
  }

  let child
  try {
    // npm installs eadp next to node. Desktop apps may have a minimal PATH.
    const env = { ...process.env, ...extraEnv }
    if (isAbsolute(executable)) {
      const path = process.platform === 'win32' ? windowsEnv(env, 'PATH') : env.PATH
      if (process.platform === 'win32') {
        for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') delete env[key]
      }
      env.PATH = [dirname(executable), path].filter(Boolean).join(delimiter)
    }
    const command = resolveInvocation(executable, args, env, cwd)
    child = spawn(command.executable, command.args, { cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    return failure(`无法启动 EADP CLI：${error.message}`)
  }

  return new Promise(resolve => {
    let bytes = 0
    let truncated = false
    let stopped = ''
    let spawnError
    let forceKill
    const stdout = []
    const stderr = []
    function capture(chunks, data) {
      const keep = Math.min(data.length, maxOutputBytes - bytes)
      if (keep > 0) chunks.push(data.subarray(0, keep))
      bytes += keep
      if (keep < data.length) truncated = true
    }
    child.stdout.on('data', data => capture(stdout, data))
    child.stderr.on('data', data => capture(stderr, data))

    function stop(reason) {
      if (stopped) return
      stopped = reason
      child.kill('SIGTERM')
      forceKill = setTimeout(() => {
        child.kill('SIGKILL')
        // A descendant may still hold a copy of the output pipes.
        child.stdout.destroy()
        child.stderr.destroy()
      }, 500)
    }
    const onAbort = () => stop('EADP 调用已取消。')
    const timer = setTimeout(() => stop(`EADP 调用超时（${timeoutMs} ms）。`), timeoutMs)
    signal?.addEventListener('abort', onAbort, { once: true })
    child.once('error', error => { spawnError = error })
    child.once('close', (code, exitSignal) => {
      clearTimeout(timer)
      clearTimeout(forceKill)
      signal?.removeEventListener('abort', onAbort)
      const out = Buffer.concat(stdout).toString('utf8').trimEnd()
      const err = Buffer.concat(stderr).toString('utf8').trimEnd()
      const sections = []
      if (stopped) sections.push(stopped)
      if (spawnError) {
        sections.push(spawnError.code === 'ENOENT'
          ? '无法启动 EADP CLI（ENOENT），请检查工作目录、eadp 可执行文件路径及 Node.js 安装。'
          : `无法运行 EADP CLI：${spawnError.message}`)
      } else if (code !== 0) {
        sections.push(exitSignal ? `eadp 收到信号 ${exitSignal}。` : `eadp 退出码 ${code}。`)
      }
      if (truncated) {
        const status = code === 0 ? 'eadp 已正常退出。' : ''
        sections.push(`${status}输出超过 ${maxOutputBytes} 字节，以下是部分结果。`)
      }
      if (out) sections.push(out)
      if (err) sections.push(out ? `stderr:\n${err}` : err)
      resolve({
        content: sections.join('\n') || 'eadp 已完成。',
        isError: Boolean(stopped || spawnError || code !== 0 || truncated),
      })
    })
  })
}
