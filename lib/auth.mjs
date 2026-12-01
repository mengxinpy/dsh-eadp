import { createHash, randomUUID } from 'node:crypto'
import { runEadp } from './run.mjs'

const gateway = '/api-gateway/sei-basic'
const dateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
})

export function isEnvironmentName(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(value) &&
    !Object.hasOwn(Object.prototype, value)
}

export function parseEnvironmentUrl(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('请输入 EADP 域名地址。')
  const address = value.trim()
  let url
  try { url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(address) ? address : 'https://' + address) } catch {
    throw new Error('请输入有效的 EADP 域名或门户网址。')
  }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('请输入 EADP 的 HTTPS 地址。')
  if (/\/sei-portal-web(?:\/|$)/.test(url.pathname)) return url.origin
  if (/\/api-gateway(?:\/|$)/.test(url.pathname)) throw new Error('请输入 EADP 域名或门户网址。')
  url.search = ''
  url.hash = ''
  return url.href.replace(/\/$/, '')
}

export function shanghaiDate(days = 0, now = new Date()) {
  const today = Date.parse(dateFormat.format(now))
  return new Date(today + days * 86_400_000).toISOString().slice(0, 10)
}

export function validExpiry(date, minimum = shanghaiDate(1)) {
  if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date) || date < minimum) return false
  const parsed = new Date(date)
  return Number.isFinite(+parsed) && parsed.toISOString().startsWith(date)
}

async function platformRequest(url, options, fetchRequest, signal, failureMessage) {
  const { body, headers, method = body ? 'POST' : 'GET' } = options
  const form = body instanceof URLSearchParams
  try {
    const response = await fetchRequest(url, {
      method,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      headers: { ...(body && !form ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body && !form ? JSON.stringify(body) : body,
    })
    if (!response.ok) throw new Error()
    const result = await response.json()
    if (result.success !== true) throw new Error()
    return result.data
  } catch {
    signal.throwIfAborted()
    throw new Error(failureMessage)
  }
}

async function authenticate(input, baseUrl, signal, ask, fetchRequest) {
  const request = (path, options, message) => platformRequest(baseUrl + gateway + path, options, fetchRequest, signal, message)
  const body = {
    account: input.account,
    password: createHash('md5').update(input.password).digest('hex'),
    reqId: randomUUID(),
  }
  const authenticatePassword = () => request('/auth/login', { body }, '登录失败，请检查域名、账号和密码。')
  let user = await authenticatePassword()
  const handled = new Set()
  while (['multiTenant', 'captchaError'].includes(user?.loginStatus) && !handled.has(user.loginStatus)) {
    handled.add(user.loginStatus)
    if (user.loginStatus === 'multiTenant') {
      const tenant = await ask({ mode: 'tenant', message: '该账号属于多个租户。请输入要登录的租户代码。' }, signal)
      body.tenant = tenant.value
    } else {
      const image = await request('/verifyCode/generate?reqId=' + body.reqId, {}, '加载图形验证码失败。')
      if (typeof image !== 'string' || image.length > 256_000 ||
          !/^data:image\/(?:jpeg|png);base64,[a-zA-Z0-9+/=]+$/.test(image)) {
        throw new Error('平台返回的验证码图片无效。')
      }
      const challenge = await ask({
        mode: 'captcha', message: '请输入图片中的验证码。', image,
      }, signal)
      body.verifyCode = challenge.value
    }
    user = await authenticatePassword()
  }
  if (user?.loginStatus === 'doubleFactor' && user.sessionId && user.userId) {
    const headers = { 'X-Sid': user.sessionId }
    await request('/verifyCode/sendVerifyCodeBySid', { headers }, '发送手机验证码失败。')
    const { value } = await ask({ mode: 'sms', message: '请输入发送到手机的验证码。' }, signal)
    const code = new URLSearchParams({ reqId: user.userId, code: value })
    await request('/verifyCode/check', { headers, body: code }, '手机验证码无效或已失效。')
    user = { ...user, loginStatus: 'success' }
  }
  if (user?.loginStatus === 'noPhone') throw new Error('该账号需要先绑定手机，才能完成平台的二次验证。')
  if (user?.loginStatus && user.loginStatus !== 'success') {
    throw new Error('登录未完成，请检查账号、密码或验证码后重试。')
  }
  if (!['GlobalAdmin', 'TenantAdmin'].includes(user?.authorityPolicy) || typeof user.sessionId !== 'string' || !user.sessionId) {
    throw new Error('此功能需要全局管理员或租户管理员账号。')
  }
  return user
}

function connectionFailure(content) {
  let code
  let message = content
  for (const line of content.split('\n')) {
    try {
      const detail = JSON.parse(line)
      if (detail?.success === false && typeof detail.message === 'string') {
        code = detail.code
        message = detail.message
        break
      }
    } catch {}
  }
  const httpStatus = message.match(/\bHTTP (\d{3})\b/)?.[1]
  if (httpStatus === '401' || httpStatus === '403') {
    return `账号已登录，平台拒绝了新签发凭据的验证请求（HTTP ${httpStatus}）。`
  }
  if (httpStatus) return `账号已登录，EADP 网关返回 HTTP ${httpStatus}，未完成连接验证。`
  if (/authorityPolicy|tenantCode/.test(message)) return '账号已登录，CLI 验证时未能确认新凭据的管理员身份或租户。'
  if (/超时|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT/.test(message)) return '账号已登录，CLI 访问 EADP 网关超时。请检查代理和网络连接。'
  if (/ENOTFOUND|EAI_AGAIN/.test(message)) return '账号已登录，CLI 无法解析 EADP 域名。请检查代理和 DNS。'
  if (/CERT_|SELF_SIGNED|UNABLE_TO_(?:VERIFY|GET_ISSUER)/.test(message)) return '账号已登录，CLI 无法校验 EADP 网关的 HTTPS 证书。'
  if (/ECONNREFUSED|ECONNRESET|EHOSTUNREACH/.test(message)) return '账号已登录，CLI 无法连接 EADP 网关。请检查代理和网络连接。'
  const diagnostic = typeof code === 'string' && /^[A-Z0-9_]{3,40}$/.test(code) ? `（${code}）` : ''
  return `账号已登录，CLI 未能验证新签发的访问凭据${diagnostic}。`
}

export async function login({
  input, executable, configDir, chooseEnvironment, signal = new AbortController().signal,
}, { ask, fetchRequest = fetch, run = runEadp } = {}) {
  const url = parseEnvironmentUrl(input.address)
  const expiresOn = input.expiresOn
  if (typeof input.account !== 'string' || !input.account.trim() || typeof input.password !== 'string' ||
      !input.password || !validExpiry(expiresOn)) {
    throw new Error('请填写账号和密码，失效日期至少为明天。')
  }
  const user = await authenticate({ ...input, account: input.account.trim() }, url, signal, ask, fetchRequest)
  if (typeof user.tenantCode !== 'string' || !user.tenantCode.trim()) {
    throw new Error('无法确认 EADP 登录租户。')
  }
  const environment = chooseEnvironment(url, user.tenantCode)
  if (!isEnvironmentName(environment)) throw new Error('无法生成环境名称。')

  const token = await platformRequest(url + gateway + '/account/createApiKey', {
    body: { appName: 'DeepSeek Harness', expiredDate: expiresOn },
    headers: { 'X-Sid': user.sessionId },
  }, fetchRequest, signal, '连接未完成，平台无法开通此账号的访问权限。')
  if (typeof token !== 'string' || !token || /[\r\n\0]/.test(token)) throw new Error('平台未返回有效的访问凭据。')

  const tokenEnv = 'DSH_EADP_' + randomUUID().replaceAll('-', '').toUpperCase()
  const result = await run(['--compact', 'env', 'add', environment, '--url', url, '--token-env', tokenEnv, '--default'], {
    executable, signal, env: { [tokenEnv]: token, EADP_CONFIG_DIR: configDir }, timeoutMs: 30_000,
  })
  if (result.isError) throw new Error(connectionFailure(result.content))
  let registration
  try { registration = JSON.parse(result.content) } catch { throw new Error('eadp CLI 返回的认证结果格式无效。') }
  if (registration.success !== true || registration.environment !== environment || registration.tenantCode !== user.tenantCode) {
    throw new Error('连接验证返回的环境或租户与登录信息不一致。')
  }
  return { environment, baseUrl: url, tenantCode: user.tenantCode, adminType: user.authorityPolicy, expiresOn, tokenEnv, token }
}
