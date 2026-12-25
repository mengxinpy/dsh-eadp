import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { isAbsolute, join } from 'node:path'
import { createApprovals, redact, sensitiveKey } from './approval.mjs'
import { hostProfile } from './profile.mjs'

const profile = hostProfile(process.argv[2])
// Core derives operation history from DSH_HOME. This process has its own profile.
process.env.DSH_HOME = profile.dir
const { apply } = await import('./core/index.mjs')
const { describeResult } = await import('./core/lib/result-view.mjs')
const bytes = () => randomBytes(32).toString('hex')
const token = bytes()
const browserSession = bytes()
const viewerSession = bytes()
const tickets = new Map()
const disposers = []
const approvals = createApprovals()
const context = {
  get: name => ({ profileContext: { dir: profile.dir }, approval: approvals })[name],
  effect: start => disposers.push(start()),
  tools: { register: definition => { tool = definition } },
  inject: (_names, use) => use({ effect: context.effect, webServer: {
    register: definition => { route = definition },
  } }),
}
let route
let tool
let host
let cookieName
let idle
let active = 0
apply(context)

const assets = new Map(await Promise.all([
  ['/', 'panel.html', 'text/html; charset=utf-8'],
  ['/panel.js', 'panel.js', 'text/javascript; charset=utf-8'],
  ['/panel.css', 'panel.css', 'text/css; charset=utf-8'],
].map(async ([path, file, type]) => [path, [type, await readFile(new URL('./' + file, import.meta.url))]])))
const viewerHtml = assets.get('/')[1].toString('utf8')
  .replaceAll('="/panel.', '="/view/panel.').replace('="/api/plugins/eadp/icon.svg"', '="/view/icon.svg"')

function reply(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

function mapJsonResponse(res, project) {
  let status = 200
  return {
    get destroyed() { return res.destroyed },
    on: (event, listener) => res.on(event, listener),
    writeHead: code => { status = code },
    end(text) {
      const payload = JSON.parse(text)
      return reply(res, status, status === 200 ? project(payload) : payload)
    },
  }
}

const rawLimit = 24_000

function sidebarOperation({ operation }) {
  if (!operation.output) return { result: null }
  const text = redact(operation.output)
  const raw = text.length > rawLimit ? text.slice(0, rawLimit) + '\n…（已截断）' : text
  const view = describeResult(text, operation) ?? operation.resultView
  if (!view) return { result: null, text: raw }
  const result = { title: view.title, fields: view.fields.filter(([name]) => !sensitiveKey(name)) }
  if (view.table) {
    const shown = view.table.columns.map((name, index) => sensitiveKey(name) ? -1 : index).filter(index => index >= 0)
    if (shown.length) result.table = {
      columns: shown.map(index => view.table.columns[index]),
      rows: view.table.rows.map(row => shown.map(index => row[index])),
      remaining: view.table.remaining,
    }
  }
  return { result, text: raw }
}

async function body(req) {
  if (req.headers['content-type'] !== 'application/json') throw new Error('请求须使用 JSON。')
  const chunks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > 131072) throw new Error('请求内容过长。')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks)) } catch { throw new Error('请求 JSON 格式无效。') }
}

function issueTicket(viewer = false) {
  const now = Date.now()
  for (const [ticket, item] of tickets) if (item.expires < now) tickets.delete(ticket)
  if (tickets.size >= 12) throw new Error('打开面板次数过多，请稍后再试。')
  const ticket = bytes()
  tickets.set(ticket, { expires: now + 60_000, viewer })
  return ticket
}

function openPanel() {
  const ticket = issueTicket()
  const address = 'http://' + host + '/open/' + ticket
  const alternative = process.env.EADP_AGENT_BROWSER
  if (alternative && !isAbsolute(alternative)) throw new Error('EADP_AGENT_BROWSER 须为绝对路径。')
  const [command, args] = alternative ? [alternative, [address]] : {
    darwin: ['/usr/bin/open', [address]],
    win32: [join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe'), ['url.dll,FileProtocolHandler', address]],
  }[process.platform] ?? ['xdg-open', [address]]
  return new Promise((resolve, reject) => {
    const opener = spawn(command, args, { stdio: 'ignore', windowsHide: true })
    opener.once('error', () => reject(new Error('无法打开 EADP 面板，请检查本机默认浏览器。')))
    opener.once('close', code => code === 0 ? resolve('已打开本机 EADP 面板。')
      : reject(new Error('无法打开 EADP 面板，请检查本机默认浏览器。')))
  }).catch(error => {
    tickets.delete(ticket)
    throw error
  })
}

async function rpc(req, res, signal) {
  if (req.method !== 'POST' || req.headers.origin || req.headers.authorization !== 'Bearer ' + token) {
    return reply(res, 403, { error: 'EADP 本机服务验证失败。' })
  }
  const { method, args } = await body(req)
  if (method === 'health') return reply(res, 200, { ok: true })
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('工具参数须为对象。')
  if (method === 'eadp_open_panel' && Object.keys(args).length === 0) {
    return reply(res, 200, { text: await openPanel() })
  }
  if (method === 'eadp_sidebar_link' && Object.keys(args).length === 0) {
    return reply(res, 200, { text: '在客户端右侧浏览器的地址栏打开 EADP 面板（链接 60 秒内使用一次）：http://' + host + '/open/' + issueTicket(true) })
  }
  if (method !== 'eadp_cli' || Object.keys(args).length !== 1 || !Array.isArray(args.args) ||
      args.args.length < 1 || args.args.length > 100 || args.args.some(arg => typeof arg !== 'string' || arg.length > 64000)) {
    throw new Error('请传入有效的 EADP 命令参数。')
  }
  const callId = randomUUID()
  const result = await approvals.withArguments(callId, args.args, () => tool.execute(args, {
    signal, callId, agent: 'local-mcp',
  }))
  return reply(res, 200, { text: redact(result) })
}

async function panelRequest(req, res, path) {
  if (!req.headers.cookie?.split(/;\s*/).includes(cookieName + '=' + browserSession)) {
    if (path === '/' && req.method === 'GET') {
      res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' })
      return res.end('请在 Codex 或 WorkBuddy 中重新打开 EADP 面板。')
    }
    return reply(res, 401, { error: '请从 EADP 工具打开本机面板。' })
  }
  const site = req.headers['sec-fetch-site']
  if (site === 'cross-site' || (req.headers.origin && req.headers.origin !== 'http://' + host)) {
    return reply(res, 403, { error: '仅允许从本机面板操作。' })
  }
  const asset = req.method === 'GET' && assets.get(path)
  if (asset) {
    res.writeHead(200, { 'Content-Type': asset[0] })
    return res.end(asset[1])
  }
  if (path === '/local/approvals' && req.headers['x-eadp-panel'] === '1') {
    if (req.method === 'GET') return reply(res, 200, { items: approvals.list(), host: profile.host })
    if (req.method === 'POST') {
      if (req.headers.origin !== 'http://' + host) return reply(res, 403, { error: '仅允许从本机面板确认。' })
      const { id, allow } = await body(req)
      if (typeof id !== 'string' || typeof allow !== 'boolean') throw new Error('确认参数不完整。')
      return approvals.decide(id, allow) ? reply(res, 200, { ok: true })
        : reply(res, 409, { error: '这条确认已处理或过期。' })
    }
  }
  if (path === route.path || path.startsWith(route.path + '/')) {
    return route.handler(req, res, { principal: { kind: 'owner' } })
  }
  return reply(res, 404, { error: '没有这个 EADP 页面。' })
}

async function viewerRequest(req, res, path) {
  if (!req.headers.cookie?.split(/;\s*/).includes(cookieName + '_view=' + viewerSession)) {
    res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' })
    return res.end('请从 EADP 工具重新生成右侧栏地址。')
  }
  if (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && req.headers.origin !== 'http://' + host)) {
    return reply(res, 403, { error: '仅允许从本机侧栏访问。' })
  }
  const resource = path.slice('/view'.length)
  if (req.method === 'POST') {
    if (req.headers.origin !== 'http://' + host || req.headers['x-dsh-eadp'] !== '1') {
      return reply(res, 403, { error: '请从 EADP 侧栏操作。' })
    }
    if (resource === '/open-approval') {
      await body(req)
      if (!approvals.list().length) return reply(res, 409, { error: '当前没有待确认的写入。' })
      return reply(res, 200, { message: await openPanel() })
    }
    if (['/login', '/login/answer', '/login/cancel', '/save', '/select', '/logout', '/delete'].includes(resource)) {
      req.url = route.path + resource
      return route.handler(req, res, { principal: { kind: 'owner' } })
    }
  }
  if (req.method !== 'GET') return reply(res, 404, { error: '此操作可在本机管理面板中完成。' })
  if (path === '/view/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    return res.end(viewerHtml)
  }
  if (resource === '/panel.js' || resource === '/panel.css') {
    const [type, contents] = assets.get(resource)
    res.writeHead(200, { 'Content-Type': type })
    return res.end(contents)
  }
  const operationDetail = /^\/operations\/\d+$/.test(resource)
  if (operationDetail || ['/state', '/resources', '/icon.svg', '/operations'].includes(resource)) {
    req.url = route.path + resource + req.url.slice(path.length)
    const output = operationDetail ? mapJsonResponse(res, sidebarOperation)
      : resource === '/state' ? mapJsonResponse(res, state => ({ ...state, pendingApprovals: approvals.list().length })) : res
    return route.handler(req, output, { principal: { kind: 'owner' } })
  }
  return reply(res, 404, { error: '没有这个 EADP 页面。' })
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'")
  if (req.headers.host !== host || !req.url?.startsWith('/')) return reply(res, 403, { error: '无效的本机地址。' })
  clearTimeout(idle)
  active++
  const controller = new AbortController()
  res.once('close', () => {
    controller.abort()
    active--
    scheduleIdle()
  })
  try {
    const path = req.url.split('?')[0]
    if (path === '/local/rpc') return await rpc(req, res, controller.signal)
    if (req.method === 'GET' && path.startsWith('/open/')) {
      const ticket = path.slice('/open/'.length)
      const item = tickets.get(ticket)
      tickets.delete(ticket)
      if (!item || item.expires < Date.now()) return reply(res, 410, { error: '打开链接已失效，请从 EADP 工具重新打开面板。' })
      const target = item.viewer ? '/view/' : '/'
      const cookie = item.viewer ? cookieName + '_view=' + viewerSession : cookieName + '=' + browserSession
      res.writeHead(303, { Location: target, 'Set-Cookie': cookie + '; Path=' + target + '; HttpOnly; SameSite=Strict' })
      return res.end()
    }
    if (path.startsWith('/view/')) return await viewerRequest(req, res, path)
    return await panelRequest(req, res, path)
  } catch (error) {
    if (!res.destroyed && !res.headersSent) return reply(res, 400, { error: redact(error.message) })
    if (!res.writableEnded) res.destroy()
  }
})

function scheduleIdle() {
  if (!active) idle = setTimeout(stop, 15 * 60_000)
}

async function stop() {
  clearTimeout(idle)
  if (!server.listening) return
  approvals.close()
  server.close()
  server.closeAllConnections()
  await Promise.allSettled(disposers.filter(Boolean).map(dispose => dispose()))
}

await new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', resolve)
})
const { port } = server.address()
host = '127.0.0.1:' + port
cookieName = 'eadp_' + port
const staging = profile.endpoint + '.' + process.pid
await writeFile(staging, JSON.stringify({ port, token, pid: process.pid }), { mode: 0o600, flag: 'wx' })
await rename(staging, profile.endpoint)
process.on('SIGTERM', () => { void stop() })
process.on('SIGINT', () => { void stop() })
scheduleIdle()
