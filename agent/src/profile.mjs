import { spawn } from 'node:child_process'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import lockfile from 'proper-lockfile'

export function hostProfile(host) {
  if (host !== 'codex' && host !== 'workbuddy') throw new Error('请指定 codex 或 workbuddy。')
  const dir = resolve(process.env.EADP_AGENT_HOME || join(homedir(), '.eadp-agent'), host)
  return { host, dir, endpoint: join(dir, 'endpoint.json') }
}

async function registered(profile) {
  let endpoint
  try {
    endpoint = JSON.parse(await readFile(profile.endpoint, 'utf8'))
  } catch {
    return null
  }
  if (!Number.isInteger(endpoint?.port) || endpoint.port < 1 || endpoint.port > 65535 ||
      !/^[a-f0-9]{64}$/.test(endpoint.token) || !Number.isSafeInteger(endpoint.pid) || endpoint.pid <= 0) return null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await call(endpoint, 'health', {}, AbortSignal.timeout(600))
      if (response.ok) return endpoint
    } catch { /* Probe the owner below before starting another broker. */ }
    try { process.kill(endpoint.pid, 0) } catch (error) { if (error.code === 'ESRCH') return null }
    await wait(100)
  }
  throw new Error('EADP 本机面板暂时无法响应。')
}

async function broker(profile, signal) {
  const live = await registered(profile)
  if (live) return live
  await mkdir(profile.dir, { recursive: true, mode: 0o700 })
  const release = await lockfile.lock(profile.dir, { retries: { retries: 32, minTimeout: 150, maxTimeout: 350 } })
  try {
    signal.throwIfAborted()
    const started = await registered(profile)
    if (started) return started
    await rm(profile.endpoint, { force: true })
    const child = spawn(process.execPath, [fileURLToPath(new URL('./broker.mjs', import.meta.url)), profile.host], {
      detached: true, stdio: 'ignore', windowsHide: true,
    })
    let error
    child.once('error', failure => { error = failure })
    child.once('exit', code => { error = new Error('EADP 本机面板启动失败（' + code + '）。') })
    child.unref()
    for (let attempt = 0; attempt < 60; attempt++) {
      if (error) throw error
      // 等启动完成再释放锁，即使请求先被取消，也避免并行连接启动第二个进程。
      const endpoint = await registered(profile)
      if (endpoint) return endpoint
      await wait(100)
    }
    child.kill()
    throw new Error('EADP 本机面板启动超时。')
  } finally {
    await release()
  }
}

function call(endpoint, method, args, signal) {
  return fetch('http://127.0.0.1:' + endpoint.port + '/local/rpc', {
    method: 'POST', signal, redirect: 'error',
    headers: { Authorization: 'Bearer ' + endpoint.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, args }),
  })
}

export async function brokerRequest(profile, method, args, signal = new AbortController().signal) {
  const endpoint = await broker(profile, signal)
  const response = await call(endpoint, method, args, signal)
  const data = await response.json()
  if (!response.ok) throw new Error(data.error ?? 'EADP 本机服务请求失败。')
  return data.text
}
