import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'
import { login, parseEnvironmentUrl, shanghaiDate, validExpiry } from '../lib/auth.mjs'
import { runEadp } from '../lib/run.mjs'

const origin = 'https://eadp.example.test'
const directoryOptions = { configDir: '/tmp/fixture-dsh-eadp', chooseEnvironment: () => 'dev-fixture' }
const user = { loginStatus: 'success', authorityPolicy: 'GlobalAdmin', sessionId: 'fixture-sid', tenantCode: 'global' }
const expiresOn = shanghaiDate(19)
const credentials = { address: 'eadp.example.test', account: 'fixture-admin', password: 'test password', expiresOn }
const response = data => Response.json({ success: true, data })
const accepted = { isError: false, content: '{"success":true,"environment":"dev-fixture","tenantCode":"global"}' }

test('normalizes pasted SEI Portal URLs while retaining custom gateway base paths', () => {
  assert.equal(parseEnvironmentUrl(origin + '/sei-portal-web/#/dashboard'), origin)
  assert.equal(parseEnvironmentUrl('eadp.example.test/sei-portal-web/login?from=https://example.test#/dashboard'), origin)
  assert.equal(parseEnvironmentUrl(origin + '/custom/?source=portal#page'), origin + '/custom')
  assert.throws(() => parseEnvironmentUrl(origin + '/api-gateway/sei-basic/auth/login'), /域名或门户网址/)
  assert.throws(() => parseEnvironmentUrl('https://user@eadp.example.test/sei-portal-web/#/dashboard'), /HTTPS/)
})

test('one form accepts a bare domain and uses the chosen expiry in the background', async () => {
  const requests = []
  const result = await login({ ...directoryOptions, input: credentials }, {
    ask: async () => assert.fail('ordinary login should not require another step'),
    async fetchRequest(url, options) {
      requests.push([url, JSON.parse(options.body), options.headers, options.redirect])
      return response(requests.length === 1 ? user : 'sk-fixture-key')
    },
    async run(args, options) {
      assert.equal(args.includes('sk-fixture-key'), false)
      assert.equal(options.env[args.at(-2)], 'sk-fixture-key')
      assert.equal(options.env.EADP_CONFIG_DIR, directoryOptions.configDir)
      return accepted
    },
  })
  assert.equal(requests[0][0], origin + '/api-gateway/sei-basic/auth/login')
  assert.equal(Object.hasOwn(requests[0][1], 'tenant'), false)
  assert.equal(requests[0][1].password, createHash('md5').update('test password').digest('hex'))
  assert.equal(requests[1][0], origin + '/api-gateway/sei-basic/account/createApiKey')
  assert.equal(requests[1][2]['X-Sid'], 'fixture-sid')
  assert.equal(requests[1][3], 'error')
  assert.equal(requests[1][1].expiredDate, expiresOn)
  assert.equal(result.baseUrl, origin)
  assert.equal(result.tenantCode, 'global')
  assert.equal(result.adminType, 'GlobalAdmin')
  assert.equal(result.expiresOn, expiresOn)
})

test('records the platform admin type for both administrator policies', async () => {
  for (const adminType of ['GlobalAdmin', 'TenantAdmin']) {
    const result = await login({ ...directoryOptions, input: credentials }, {
      fetchRequest: async url => response(url.endsWith('/login') ? { ...user, authorityPolicy: adminType } : 'sk-fixture-key'),
      run: async () => accepted,
    })
    assert.equal(result.adminType, adminType)
  }
})

test('rejects unsafe URLs, expired or invalid dates and ordinary user accounts', async () => {
  assert.throws(() => parseEnvironmentUrl('http://eadp.example.test'), /HTTPS/)
  assert.equal(validExpiry(shanghaiDate()), false)
  assert.equal(validExpiry('2999-02-30'), false)
  await assert.rejects(login({ ...directoryOptions, input: { ...credentials, address: 'http://eadp.example.test' } }, {
    fetchRequest: async () => assert.fail('unsafe address must never be requested'),
  }), /HTTPS/)
  await assert.rejects(login({ ...directoryOptions, input: credentials }, {
    fetchRequest: async url => {
      assert.match(url, /auth\/login$/)
      return response({ ...user, authorityPolicy: 'NormalUser' })
    },
  }), /管理员账号/)
})

test('connection validation distinguishes transport errors from a rejected key without exposing it', async () => {
  const key = 'sk-fixture-sensitive'
  for (const [message, expected] of [
    ['请求失败（ENOTFOUND）', /无法解析 EADP 域名/],
    ['请求超时：30000ms', /访问 EADP 网关超时/],
    ['HTTP 401：invalid key ' + key, /平台拒绝了新签发凭据的验证请求/],
    ['EADP 请求失败：invalid key ' + key, /未能验证新签发的访问凭据/],
  ]) {
    await assert.rejects(login({ ...directoryOptions, input: credentials }, {
      fetchRequest: async address => response(address.endsWith('/login') ? user : key),
      run: async () => ({
        content: 'eadp 退出码 1\n' + JSON.stringify({ success: false, code: 'EADP_REQUEST_FAILED', message }),
        isError: true,
      }),
    }), error => {
      assert.match(error.message, expected)
      assert.equal(error.message.includes(key), false)
      return true
    })
  }
})

test('the sidebar flow asks for a tenant and challenge codes only when required by EADP', async () => {
  const dialogs = []
  const calls = []
  let attempt = 0
  const result = await login({ ...directoryOptions, input: credentials }, {
    ask: async options => {
      dialogs.push(options.mode)
      if (options.mode === 'tenant') return { value: 'global' }
      if (options.mode === 'captcha') {
        assert.equal(options.image, 'data:image/jpeg;base64,aW1hZ2U=')
        return { value: 'img7' }
      }
      return { value: '123456' }
    },
    fetchRequest: async (url, options) => {
      const parsed = new URL(url)
      const action = parsed.pathname.split('/').at(-1)
      calls.push(action)
      if (action === 'login') {
        const request = JSON.parse(options.body)
        if (++attempt === 1) return response({ loginStatus: 'multiTenant' })
        assert.equal(request.tenant, 'global')
        if (attempt === 2) return response({ loginStatus: 'captchaError' })
        assert.equal(request.verifyCode, 'img7')
        return response({ ...user, userId: 'fixture-id', loginStatus: 'doubleFactor' })
      }
      if (action === 'generate') return response('data:image/jpeg;base64,aW1hZ2U=')
      assert.equal(options.headers['X-Sid'], 'fixture-sid')
      if (action === 'check') assert.equal(options.body.toString(), 'reqId=fixture-id&code=123456')
      return response(action === 'createApiKey' ? 'sk-fixture-key' : 'ok')
    },
    run: async () => accepted,
  })
  assert.deepEqual(dialogs, ['tenant', 'captcha', 'sms'])
  assert.deepEqual(calls, ['login', 'login', 'generate', 'login', 'sendVerifyCodeBySid', 'check', 'createApiKey'])
  assert.equal(result.environment, 'dev-fixture')
})

test('real CLI validates the generated credential via a loopback EADP fixture', async t => {
  const executable = process.env.EADP_TEST_EXECUTABLE ?? 'eadp'
  if ((await runEadp(['--version'], { executable })).isError) return t.skip('eadp CLI is unavailable')
  const configDir = await mkdtemp(join(tmpdir(), 'dsh-eadp-auth-test-'))
  t.after(() => rm(configDir, { recursive: true, force: true }))
  const key = 'sk-loopback-fixture'
  let validated = false
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    validated = url.pathname === '/api-gateway/sei-basic/account/getByApiKey' &&
      url.searchParams.get('apiKey') === key && req.headers['x-api-token'] === key
    res.writeHead(validated ? 200 : 400, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ success: validated, data: { tenantCode: 'global', authorityPolicy: 'GlobalAdmin' } }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const result = await login({
    ...directoryOptions, input: { ...credentials, address: origin + '/sei-portal-web/#/dashboard' }, configDir, executable,
  }, {
    fetchRequest: async url => response(url.endsWith('/login') ? user : key),
    run(args, options) {
      return runEadp(args.map(arg => arg === origin ? 'http://127.0.0.1:' + server.address().port : arg), options)
    },
  })
  assert.equal(validated, true)
  const config = await readFile(join(configDir, 'config.yaml'), 'utf8')
  assert.match(config, /tokenEnv: DSH_EADP_/)
  assert.equal(config.includes(key), false)
  assert.equal(result.environment, 'dev-fixture')
})
