import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createLoginFlow } from './login-flow.mjs'

const iconSvg = readFileSync(new URL('../icon.svg', import.meta.url))
const iconTag = '"' + createHash('sha256').update(iconSvg).digest('hex').slice(0, 12) + '"'

const prefix = '/api/plugins/eadp'
const defaultOperationLimit = 50
const maximumOperationLimit = 200

function reply(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

function queryValue(query, name) {
  const value = query.get(name)?.trim()
  return value ? value : undefined
}

function parseTime(query, name) {
  const text = queryValue(query, name)
  if (text === undefined) return undefined
  if (/^\d+$/.test(text)) {
    const time = Number(text)
    if (Number.isSafeInteger(time)) return time
  } else {
    const time = Date.parse(text)
    if (Number.isFinite(time)) return time
  }
  throw new Error(name + ' 参数须为 ISO 时间或毫秒时间戳。')
}

function parseNumber(query, name, minimum, maximum, message) {
  const text = queryValue(query, name)
  if (text === undefined) return undefined
  const number = /^\d+$/.test(text) ? Number(text) : NaN
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) throw new Error(message)
  return number
}

function parseOperationQuery(search = '') {
  const query = new URLSearchParams(search)
  const kind = queryValue(query, 'kind')
  if (kind !== undefined && kind.length > 32) throw new Error('kind 参数无效。')
  return {
    kind,
    from: parseTime(query, 'from'),
    to: parseTime(query, 'to'),
    limit: parseNumber(query, 'limit', 1, maximumOperationLimit, 'limit 参数须为 1 到 200 之间的整数。') ?? defaultOperationLimit,
    offset: parseNumber(query, 'offset', 0, Number.MAX_SAFE_INTEGER, 'offset 参数须为非负整数。') ?? 0,
  }
}

async function readBody(req) {
  if (typeof req.headers['content-type'] !== 'string' ||
      req.headers['content-type'].split(';')[0] !== 'application/json') {
    throw new Error('请求须使用 JSON 格式。')
  }
  const chunks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > 4096) throw new Error('请求数据过长。')
    chunks.push(chunk)
  }
  let object
  try { object = JSON.parse(Buffer.concat(chunks)) } catch { throw new Error('请求 JSON 格式无效。') }
  if (!object || Array.isArray(object) || typeof object !== 'object') throw new Error('请求须为 JSON 对象。')
  return object
}

export function registerRoutes(ctx, panel, lifetime = new AbortController().signal) {
  const login = createLoginFlow(panel.connect, lifetime)
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: prefix,
    auth: 'required',
    async handler(req, res, peer) {
      // 图标走插件自己的路由：0.2.1 的 client-modules 没有 /plugins/<pkg>/assets 路由
      const iconPath = req.url.split('?')[0].slice(prefix.length)
      if (req.method === 'GET' && iconPath === '/icon.svg') {
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'no-cache',
          ETag: iconTag,
        })
        return res.end(iconSvg)
      }
      const origin = req.headers.origin
      const expectedOrigin = req.headers.host
      // 0.2.2 起 webServer 不再传第三参 peer（principal 已移除），此时只能靠 header + 同源校验。
      const foreignPeer = peer !== undefined && peer?.principal?.kind !== 'owner'
      if (foreignPeer || req.headers['x-dsh-eadp'] !== '1' ||
          req.headers['sec-fetch-site'] === 'cross-site' ||
          origin && origin !== 'dsh-app://app' && origin !== 'http://' + expectedOrigin && origin !== 'https://' + expectedOrigin) {
        return reply(res, 403, { ok: false, error: '请从本机 DSH 侧栏操作 EADP。' })
      }
      const path = req.url.split('?')[0].slice(prefix.length)
      const action = new AbortController()
      res.on('close', () => action.abort())
      try {
        if (req.method === 'GET' && path === '/state') return reply(res, 200, await panel.state())
        if (req.method === 'GET' && path === '/resources') {
          return reply(res, 200, { resources: await panel.resources(action.signal) })
        }
        if (req.method === 'GET' && path === '/operations') {
          const index = req.url.indexOf('?')
          const filters = parseOperationQuery(index === -1 ? '' : req.url.slice(index + 1))
          const history = await panel.operations(filters)
          return reply(res, 200, { ok: true, ...history, ...filters })
        }
        const operationId = path.match(/^\/operations\/(\d+)$/)?.[1]
        if (req.method === 'GET' && operationId) {
          const operation = await panel.operation(Number(operationId))
          return operation
            ? reply(res, 200, { operation })
            : reply(res, 404, { ok: false, error: '这条操作记录已不在列表中。' })
        }
        if (req.method !== 'POST' || !['/login', '/login/answer', '/login/cancel', '/save', '/select', '/logout', '/delete'].includes(path)) {
          return reply(res, 404, { ok: false, error: '没有这个 EADP 操作。' })
        }
        const body = await readBody(req)
        const { environment } = body
        let result = { ok: true }
        if (path === '/login') result = await login.start(body, action.signal)
        if (path === '/login/answer') {
          if (typeof body.value !== 'string' || !body.value.trim() || body.value.length > 100) {
            throw new Error('请输入有效的验证信息。')
          }
          result = await login.answer(body.id, body.value.trim(), action.signal)
        }
        if (path === '/login/cancel') login.cancel(body.id)
        if (path === '/save') await panel.save(body, action.signal)
        if (path === '/select') await panel.select(environment, action.signal)
        if (path === '/logout') await panel.disconnect(environment, action.signal)
        if (path === '/delete') await panel.remove(environment, action.signal)
        if (!res.destroyed) reply(res, 200, result)
      } catch (error) {
        if (!res.destroyed) reply(res, 400, { ok: false, error: error.message })
      }
    },
  }), 'EADP sidebar API')
}
