import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

import { createApprovals, redact } from '../src/approval.mjs'

const version = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version
const runtime = fileURLToPath(new URL('../dist/eadp-agent-' + version + '/plugins/eadp/runtime/mcp.mjs', import.meta.url))
const approvalPath = '/local/approvals'
const panelPath = '/api/plugins/eadp'
const key = 'sk-eadp-fixture-local-key'
const password = 'only-in-fixture-password'
const passwordHash = createHash('md5').update(password).digest('hex')
const sid = 'fixture-login-session-id'
const account = 'fixture-admin'
const secretValues = [key, password, passwordHash, sid, account, 'embedded-secret']
const expiresOn = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)

function assertNoCredentials(value) {
  const text = JSON.stringify(value)
  assert.ok(secretValues.every(secret => !text.includes(secret)), 'credential marker in chat or page response')
}

async function until(read) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = await read()
    if (result) return result
    await wait(40)
  }
  throw new Error('fixture wait expired')
}

test('approval is single-use and aborts with its MCP call', async () => {
  const approvals = createApprovals()
  const controller = new AbortController()
  const request = approvals.withArguments('1', ['resource', '--data={"name":"示例","ClientSecret":"embedded-secret"}'],
    () => approvals.request({ callId: '1', reason: '测试', signal: controller.signal }))
  assert.match(approvals.list()[0].args[1], /示例/)
  assertNoCredentials(approvals.list())
  assert.equal(approvals.decide('1', true), true)
  assert.equal(approvals.decide('1', true), false)
  assert.equal(await request, 'allowed-once')
  const pending = approvals.request({ callId: '2', signal: controller.signal })
  controller.abort()
  assert.equal(await pending, 'denied')
  assert.equal(approvals.list().length, 0)
  assert.equal(redact('{"count":2,"nextPageToken":"a","api_key":{"nested":15}}'),
    '{"count":2,"nextPageToken":"a","api_key":"[已隐去]"}')
})

test('local agent installation, browser, login, read, approval and persistence', {
  skip: !process.env.EADP_TEST_CLI && 'set EADP_TEST_CLI to an eadp-cli 0.13.17 executable', timeout: 90_000,
}, async t => {
  const temp = await mkdtemp(join(tmpdir(), 'eadp-agent-test-'))
  const clients = []
  const peers = []
  const browserFile = join(temp, 'opened.txt')
  const opener = join(temp, 'opener')
  const mutation = []
  let browser
  const brokers = new Set()
  t.after(async () => {
    await browser?.close()
    await Promise.allSettled(clients.map(client => client.close()))
    for (const pid of brokers) {
      try { process.kill(pid, 'SIGTERM') } catch (error) { if (error.code !== 'ESRCH') throw error }
    }
    for (const peer of peers) { peer.close(); peer.closeAllConnections() }
    await rm(temp, { recursive: true, force: true })
  })
  await writeFile(opener, '#!' + process.execPath + '\nrequire("node:fs").writeFileSync(process.env.EADP_TEST_OPENED, process.argv[2])\n', { mode: 0o700 })
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', join(temp, 'key.pem'), '-out', join(temp, 'cert.pem')], { stdio: 'ignore' })
  const tls = { cert: await readFile(join(temp, 'cert.pem')), key: await readFile(join(temp, 'key.pem')) }
  const app = { id: 'id-base', code: 'BASE', name: '基础应用', rank: 1 }
  const rows = [app]
  async function platform({ challenge = false } = {}) {
    const tenantCode = challenge ? 'fixture-tenant' : 'global'
    const authorityPolicy = challenge ? 'TenantAdmin' : 'GlobalAdmin'
    const server = createServer(tls, async (req, res) => {
      try {
        const url = new URL(req.url, 'https://127.0.0.1')
        const route = url.pathname.replace(/^\/api-gateway\/[^/]+\//, '')
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const text = Buffer.concat(chunks).toString()
        const data = text && JSON.parse(text)
        const ok = value => {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ success: true, data: value }))
        }
        if (route === 'auth/login') {
          assert.equal(data.password, passwordHash)
          if (data.account !== account) return res.end('{"success":false}')
          if (challenge && !data.tenant) return ok({ loginStatus: 'multiTenant' })
          return ok({ loginStatus: 'success', sessionId: sid, authorityPolicy, tenantCode })
        }
        if (route === 'account/createApiKey') {
          assert.equal(req.headers['x-sid'], sid)
          assert.equal(data.expiredDate, expiresOn)
          return ok(key)
        }
        assert.equal(req.headers['x-api-token'], key)
        if (route === 'account/getByApiKey') return ok({ tenantCode, authorityPolicy })
        if (route === 'appModule/findAll') return ok(rows)
        if (route === 'appModule/findByCode') return ok(rows.find(row => row.code === url.searchParams.get('code')) ?? null)
        if (route === 'appModule/findOne') return ok(rows.find(row => row.id === url.searchParams.get('id')) ?? null)
        if (route === 'appModule/save') {
          const row = { ...data, id: 'id-' + data.code }
          rows.push(row)
          mutation.push(row.code)
          return ok(row)
        }
        if (route === 'contentTemplate/findAll') return ok([{ code: 'NOTICE', name: '通知模板' }])
        res.writeHead(404)
        res.end('{"success":false}')
      } catch {
        res.writeHead(500)
        res.end('{"success":false}')
      }
    })
    peers.push(server)
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    return 'https://127.0.0.1:' + server.address().port
  }
  const source = await platform({ challenge: true })
  const target = await platform()
  const workbuddyHistory = join(temp, 'workbuddy', 'eadp')
  await mkdir(workbuddyHistory, { recursive: true })
  await writeFile(join(workbuddyHistory, 'operations.jsonl'), JSON.stringify({
    id: 1, time: new Date().toISOString(), environment: null, label: '历史记录脱敏示例', kind: 'read', status: 'success',
    output: [JSON.stringify({ type: 'meta', schema: ['name', 'api-secret', 'accessToken'] }),
      JSON.stringify({ type: 'row', v: ['可显示的查询结果', 'embedded-secret', key] })].join('\n'),
  }) + '\n')

  async function connect(host) {
    const client = new Client({ name: 'fixture-' + host, version: '1.0.0' })
    clients.push(client)
    const config = host === 'workbuddy' ? JSON.parse(execFileSync(process.execPath, [
      join(runtime, '../../../../setup.mjs'), host, process.env.EADP_TEST_CLI,
    ], { encoding: 'utf8' })).mcpServers['dsh-eadp-manager'] : { command: process.execPath, args: [runtime, host] }
    await client.connect(new StdioClientTransport({ ...config, env: {
      EADP_AGENT_HOME: temp, EADP_CONFIG_DIR: temp, EADP_EXECUTABLE: process.env.EADP_TEST_CLI,
      EADP_AGENT_BROWSER: opener, EADP_TEST_OPENED: browserFile,
      NODE_EXTRA_CA_CERTS: join(temp, 'cert.pem'), NO_PROXY: 'localhost,127.0.0.1',
    } }))
    assert.deepEqual((await client.listTools()).tools.map(tool => tool.name).sort(), ['eadp_cli', 'eadp_open_panel', 'eadp_sidebar_link'])
    return client
  }

  async function result(client, name, args = {}, options) {
    const reply = await client.callTool({ name, arguments: args }, undefined, options)
    assertNoCredentials(reply)
    return { ok: !reply.isError, text: reply.content[0].text }
  }

  async function endpoint(host) {
    const info = JSON.parse(await readFile(join(temp, host, 'endpoint.json'), 'utf8'))
    brokers.add(info.pid)
    return info
  }

  const codex = await connect('codex')
  const codexSecond = await connect('codex')
  const workbuddy = await connect('workbuddy')
  const [help, catalog, blocked] = await Promise.all([
    result(codex, 'eadp_cli', { args: ['--help'] }),
    result(codexSecond, 'eadp_cli', { args: ['resource', 'inspect'] }),
    result(workbuddy, 'eadp_cli', { args: ['resource', 'query', 'app-module'] }),
  ])
  assert.match(help.text, /Usage/)
  assert.match(catalog.text, /basic-notification-template/)
  assert.equal(blocked.ok, false)
  assert.match(blocked.text, /登录/)
  await endpoint('codex')
  await endpoint('workbuddy')
  if (process.env.EADP_TEST_PLAYWRIGHT) {
    const { chromium } = await import(pathToFileURL(process.env.EADP_TEST_PLAYWRIGHT))
    browser = await chromium.launch({ executablePath: process.env.EADP_TEST_CHROME, headless: true })
  }

  async function open(client, name) {
    const opened = await result(client, 'eadp_open_panel')
    assert.equal(opened.ok, true, opened.text)
    assert.doesNotMatch(opened.text, /https?:\/\//)
    const url = await readFile(browserFile, 'utf8')
    const origin = new URL(url).origin
    if (browser) {
      const context = await browser.newContext({ viewport: { width: 460, height: 840 } })
      const page = await context.newPage()
      page.setDefaultTimeout(7000)
      await page.goto(url)
      await page.getByText(name, { exact: true }).waitFor()
      const cookie = (await context.cookies()).map(entry => entry.name + '=' + entry.value).join('; ')
      return { page, cookie, origin, url }
    }
    const response = await fetch(url, { redirect: 'manual' })
    assert.equal(response.status, 303)
    return { cookie: response.headers.get('set-cookie').split(';')[0], origin, url }
  }

  async function api(panel, path, data, extra = {}) {
    const headers = { Cookie: panel.cookie, 'X-DSH-EADP': '1', 'X-EADP-Panel': '1', ...extra }
    const options = { headers }
    if (data) {
      Object.assign(headers, { Origin: panel.origin, 'Content-Type': 'application/json', ...extra })
      Object.assign(options, { method: 'POST', body: JSON.stringify(data) })
    }
    const response = await fetch(panel.origin + path, options)
    const value = await response.json().catch(() => null)
    assertNoCredentials(value)
    return { status: response.status, value }
  }

  const panel = await open(codex, 'Codex')
  assert.equal((await fetch(panel.url)).status, 410)
  const login = address => ({ address: address + '/sei-portal-web/#/dashboard', account, password, expiresOn })
  assert.equal((await api(panel, panelPath + '/login', { ...login(source), account: 'bad' })).status, 400)
  if (panel.page) {
    const page = panel.page
    await page.getByLabel('EADP 地址', { exact: true }).fill(source)
    await page.getByRole('button', { name: '仅保存地址' }).click()
    await page.getByText('已保存环境。', { exact: true }).waitFor()
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('管理员账号', { exact: true }).fill(account)
    await page.getByLabel('密码', { exact: true }).fill(password)
    await page.getByLabel('失效日期', { exact: true }).fill(expiresOn)
    await page.getByRole('button', { name: '登录并保存' }).click()
    await page.getByLabel('租户代码').fill('fixture-tenant')
    await page.getByRole('button', { name: '验证', exact: true }).click()
    await page.getByText('已连接，可以在聊天中操作 EADP。', { exact: true }).waitFor()
  } else {
    assert.equal((await api(panel, panelPath + '/save', { address: source })).status, 200)
    const { value } = await api(panel, panelPath + '/login', login(source))
    assert.equal(value.challenge.mode, 'tenant')
    assert.equal((await api(panel, panelPath + '/login/answer', { id: value.id, value: 'fixture-tenant' })).status, 200)
  }
  const first = (await api(panel, panelPath + '/state')).value.currentEnvironment
  assert.equal((await api(panel, panelPath + '/login', login(target))).status, 200)
  const selected = (await api(panel, panelPath + '/state')).value.currentEnvironment
  assert.notEqual(first, selected)
  assert.equal((await api(panel, panelPath + '/select', { environment: first })).status, 200)
  assert.equal((await api(panel, panelPath + '/state')).value.currentEnvironment, first)

  const previewArgs = ['resource', 'write', 'app-module', '--env', selected, '--data', JSON.stringify({ code: 'CHANGED', name: '审批测试', rank: 1 })]
  const read = await result(codexSecond, 'eadp_cli', { args: ['resource', 'query', 'basic-notification-template'] })
  assert.match(read.text, /NOTICE/)
  assert.match(read.text, /\| 名称 \| 编码 \|/)
  assert.doesNotMatch(read.text, /\{"kind"/)
  const rawRead = await result(codexSecond, 'eadp_cli', { args: ['resource', 'query', 'basic-notification-template'], format: 'json' })
  assert.equal(JSON.parse(rawRead.text).items[0].code, 'NOTICE')
  const preview = await result(codex, 'eadp_cli', { args: previewArgs })
  assert.equal(preview.ok, true, preview.text)
  assert.match(preview.text, /变更预览/)
  assert.equal(mutation.length, 0)
  const write = () => result(codexSecond, 'eadp_cli', { args: [...previewArgs, '--apply'] })
  let pending = write()
  let item = await until(async () => (await api(panel, approvalPath)).value.items[0])
  assert.match(item.args.join(' '), /CHANGED/)
  assert.equal(mutation.length, 0)
  assert.equal((await api(panel, approvalPath, { id: item.id, allow: true }, { Origin: 'https://example.test' })).status, 403)
  assert.equal((await api(panel, approvalPath, { id: item.id, allow: false })).status, 200)
  assert.match((await pending).text, /未获确认/)
  assert.equal(mutation.length, 0)
  pending = write()
  item = await until(async () => (await api(panel, approvalPath)).value.items[0])
  if (panel.page) await panel.page.getByRole('button', { name: '确认本次写入' }).click()
  else assert.equal((await api(panel, approvalPath, { id: item.id, allow: true })).status, 200)
  const applied = await pending
  assert.equal(applied.ok, true, applied.text)
  assert.deepEqual(mutation, ['CHANGED'])
  assert.equal((await api(panel, approvalPath, { id: item.id, allow: true })).status, 409)
  const controller = new AbortController()
  const cancelled = result(codexSecond, 'eadp_cli', { args: [...previewArgs, '--apply'] }, { signal: controller.signal })
  await until(async () => (await api(panel, approvalPath)).value.items[0])
  controller.abort()
  await assert.rejects(cancelled)
  await until(async () => (await api(panel, approvalPath)).value.items.length === 0)
  assert.deepEqual(mutation, ['CHANGED'])

  const viewer = await result(codex, 'eadp_sidebar_link')
  const viewerUrl = viewer.text.match(/http:\/\/\S+$/)[0]
  const response = await fetch(viewerUrl, { redirect: 'manual' })
  assert.equal(response.headers.get('location'), '/view/')
  const view = { cookie: response.headers.get('set-cookie').split(';')[0], origin: new URL(viewerUrl).origin }
  assert.equal((await api(view, '/view/state')).status, 200)
  assert.equal((await api(view, '/view/select', { environment: selected }, { Origin: 'https://example.test' })).status, 403)
  assert.equal((await api(view, '/view/select', { environment: selected }, { 'X-DSH-EADP': '0' })).status, 403)
  assert.equal((await api(view, '/view/login', login(source), { Origin: 'https://example.test' })).status, 403)
  const challenge = await api(view, '/view/login', login(source))
  assert.equal(challenge.value.challenge.mode, 'tenant')
  assertNoCredentials(challenge.value)
  assert.equal((await api(view, '/view/login/cancel', { id: challenge.value.id })).status, 200)
  assert.equal((await api(view, '/view/delete', { environment: first }, { Origin: 'https://example.test' })).status, 403)
  assert.equal((await api(view, '/view/approvals', { id: item.id, allow: true })).status, 404)
  const historyResponse = await api(view, '/view/operations?kind=preview&limit=1')
  assert.equal(historyResponse.status, 200)
  assert.equal(historyResponse.value.operations.length, 1)
  const [previewRecord] = historyResponse.value.operations
  assert.equal(previewRecord.kind, 'preview')
  const summary = (await api(view, '/view/operations/' + previewRecord.id)).value
  assert.ok(!Object.hasOwn(summary, 'hasFullResult'))
  assert.equal(summary.result.title, '变更预览')
  assert.ok(!Object.hasOwn(summary, 'output') && !Object.hasOwn(summary, 'args'))
  assert.equal(typeof summary.text, 'string')
  assert.match(summary.text, /app-module|CHANGED/)
  assert.equal((await fetch(view.origin + '/view/operations/' + previewRecord.id)).status, 401)
  pending = write()
  item = await until(async () => (await api(panel, approvalPath)).value.items[0])
  assert.equal((await api(view, '/view/state')).value.pendingApprovals, 1)
  assert.equal((await api(view, '/view/open-approval', {})).status, 200)
  assert.match(await readFile(browserFile, 'utf8'), /\/open\//)
  assert.equal((await api(panel, approvalPath, { id: item.id, allow: false })).status, 200)
  assert.match((await pending).text, /未获确认/)
  assert.equal((await api(view, '/view/state')).value.pendingApprovals, 0)
  assert.equal((await api(view, '/view/open-panel', {})).status, 404)
  assert.equal((await api(view, '/view/open-approval', {})).status, 409)
  assert.equal((await api(view, panelPath + '/state')).status, 401)
  assert.equal((await api(view, panelPath + '/login', login(source))).status, 401)
  assert.equal((await api(view, approvalPath, { id: item.id, allow: true })).status, 401)
  const saveAddress = 'https://sidebar-fixture.example.test'
  if (browser) {
    const additional = await result(codex, 'eadp_sidebar_link')
    const page = await browser.newPage({ viewport: { width: 340, height: 720 } })
    await page.goto(additional.text.match(/http:\/\/\S+$/)[0])
    await page.getByRole('heading', { name: 'dsh-eadp-manager', exact: true }).waitFor()
    assert.equal(await page.title(), 'dsh-eadp-manager')
    await page.getByText('组织人员、权限与平台配置', { exact: true }).waitFor()
    await page.getByRole('button', { name: '新增环境' }).click()
    await page.getByLabel('EADP 地址').fill(saveAddress)
    await page.getByRole('button', { name: '仅保存地址' }).click()
    await page.getByRole('button', { name: 'sidebar-fixture 未登录' }).waitFor()
    await page.getByText('租户管理员', { exact: true }).waitFor()
    await page.getByRole('button', { name: selected + ' 已登录 全局管理员', exact: true }).click()
    await page.getByRole('button', { name: '选用', exact: true }).click()
    await page.getByText('已切换当前环境。', { exact: true }).waitFor()
    const portal = page.getByRole('link', { name: '打开门户' })
    assert.equal(await portal.getAttribute('href'), target + '/#/user/login')
    await page.getByRole('button', { name: first + ' 已登录 租户管理员', exact: true }).click()
    assert.equal(await portal.getAttribute('href'), source + '/#/user/login')
    await page.getByRole('button', { name: selected + ' 已登录 全局管理员', exact: true }).click()
    assert.equal((await api(panel, panelPath + '/state')).value.currentEnvironment, selected)
    const history = page.getByRole('button', { name: '最近操作' })
    const preview = page.getByText('预览 · 写入应用模块', { exact: false }).first()
    await preview.waitFor()
    await history.click()
    assert.equal(await history.getAttribute('aria-expanded'), 'false')
    await preview.waitFor({ state: 'hidden' })
    await history.click()
    await preview.waitFor()
    await page.getByLabel('按类型筛选操作').selectOption('preview')
    await page.getByLabel('按时间筛选操作').selectOption('today')
    await preview.click()
    await page.getByText('变更预览', { exact: true }).waitFor()
    await page.getByRole('region', { name: '记录预览' }).waitFor()
    await page.getByText('原始输出', { exact: true }).click()
    await page.locator('.eadp-output').waitFor()
    assert.ok((await page.locator('.eadp-output').textContent()).length > 0)
    assert.equal(await page.getByRole('button', { name: /本机管理|在本机查看/ }).count(), 0)
    assert.equal(await page.getByText('切换环境', { exact: true }).count(), 0)
    await page.getByText('查看能力', { exact: true }).click()
    const configuration = page.locator('.eadp-capability-group').filter({ has: page.getByText('后台配置', { exact: false }) }).first()
    await configuration.locator('summary').click()
    const tags = configuration.locator('li').filter({ has: page.getByText('应用模块', { exact: true }) }).locator('[data-action]')
    assert.ok(new Set(await tags.evaluateAll(elements => elements.map(el => getComputedStyle(el).color))).size >= 4)
    await page.getByRole('searchbox', { name: '搜索可操作项' }).fill('消息模板')
    await page.getByText('消息模板', { exact: true }).waitFor()
    assert.equal(await page.getByText('通知群组', { exact: true }).count(), 0)
    assert.equal(await page.locator('input[type=password]').count(), 0)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 340)
    await page.getByRole('button', { name: '退出登录', exact: true }).click()
    await page.getByRole('button', { name: '确认退出', exact: true }).click()
    await page.getByRole('button', { name: selected + ' 未登录', exact: true }).waitFor()
    await page.getByRole('button', { name: '登录授权', exact: true }).click()
    await page.getByLabel('管理员账号', { exact: true }).fill(account)
    await page.getByLabel('密码', { exact: true }).fill(password)
    await page.getByLabel('失效日期').fill(expiresOn)
    await page.getByRole('button', { name: '登录并授权' }).click()
    await page.getByText('已授权，CLI 可以使用此环境。').waitFor()
    await page.getByRole('button', { name: '重新授权' }).waitFor()
    await page.getByRole('button', { name: first + ' 已登录 租户管理员', exact: true }).click()
    await page.getByRole('button', { name: '重新授权' }).click()
    assert.equal(await page.getByLabel('EADP 地址').inputValue(), source)
    await page.getByLabel('管理员账号', { exact: true }).fill(account)
    await page.getByLabel('密码', { exact: true }).fill(password)
    await page.getByLabel('失效日期').fill(expiresOn)
    await page.getByRole('button', { name: '登录并授权' }).click()
    await page.getByLabel('租户代码').fill('fixture-tenant')
    await page.getByRole('button', { name: '验证', exact: true }).click()
    await page.getByText('已授权，CLI 可以使用此环境。').waitFor()
    assert.equal((await api(view, '/view/state')).value.currentEnvironment, first)
    await page.getByRole('button', { name: 'sidebar-fixture 未登录', exact: true }).click()
    await page.getByRole('button', { name: '删除', exact: true }).click()
    await page.getByRole('button', { name: '确认删除', exact: true }).click()
    await page.getByRole('button', { name: 'sidebar-fixture 未登录', exact: true }).waitFor({ state: 'detached' })
    assert.equal((await api(view, '/view/save', { address: saveAddress })).status, 200)
    await page.close()
  } else {
    assert.equal((await api(view, '/view/save', { address: saveAddress })).status, 200)
    assert.equal((await api(view, '/view/select', { environment: selected })).status, 200)
  }
  assert.equal((await api(view, '/view/select', { environment: first })).status, 200)

  const other = await open(workbuddy, 'WorkBuddy')
  assert.equal((await api(other, panelPath + '/state')).value.environments.length, 0)
  assert.equal((await api(other, panelPath + '/login', login(target))).status, 200)
  assert.match((await result(workbuddy, 'eadp_cli', { args: ['resource', 'query', 'app-module'] })).text, /CHANGED/)
  const workView = await result(workbuddy, 'eadp_sidebar_link')
  const workUrl = workView.text.match(/http:\/\/\S+$/)[0]
  const workTicket = await fetch(workUrl, { redirect: 'manual' })
  const workCookie = workTicket.headers.get('set-cookie').split(';')[0]
  const masked = await api({ cookie: workCookie, origin: new URL(workUrl).origin }, '/view/operations/1')
  assert.deepEqual(masked.value.result.table, { columns: ['名称'], rows: [['可显示的查询结果']], remaining: 0 })
  if (browser) {
    const workPage = await result(workbuddy, 'eadp_sidebar_link')
    const page = await browser.newPage({ viewport: { width: 270, height: 730 }, colorScheme: 'dark' })
    await page.goto(workPage.text.match(/http:\/\/\S+$/)[0])
    await page.getByRole('heading', { name: 'dsh-eadp-manager', exact: true }).waitFor()
    await page.getByRole('heading', { name: '环境列表' }).waitFor()
    await page.getByText('全局管理员', { exact: true }).waitFor()
    await page.getByText('查询应用模块', { exact: true }).click()
    await page.getByRole('region', { name: '记录预览' }).waitFor()
    const title = page.locator('.eadp-result-title').first()
    assert.notEqual(await title.evaluate(el => getComputedStyle(el).color), await page.locator('h1').evaluate(el => getComputedStyle(el).color))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 270)
    await page.close()
  }
  await other.page?.close()
  const old = await endpoint('codex')
  await panel.page?.close()
  process.kill(old.pid, 'SIGTERM')
  await until(() => { try { process.kill(old.pid, 0) } catch (error) { return error.code === 'ESRCH' } })
  const restarted = await open(codex, 'Codex')
  await endpoint('codex')
  const restored = (await api(restarted, panelPath + '/state')).value
  assert.equal(restored.currentEnvironment, first)
  assert.equal(restored.environments.length, 3)
  assert.ok(restored.environments.some(environment => environment.baseUrl === saveAddress && !environment.signedIn))
  assert.ok(restored.operations.some(record => record.kind === 'write' && record.success))
  if (restarted.page) {
    await restarted.page.getByText('组织人员、权限与平台配置', { exact: true }).waitFor()
    const history = restarted.page.getByRole('button', { name: '最近操作' })
    const summary = restarted.page.locator('summary').filter({ has: restarted.page.getByText('写入应用模块', { exact: true }) })
      .filter({ hasText: '成功' })
    await summary.click()
    await restarted.page.locator('.ep-detail-body').getByText('原始输出', { exact: true }).click()
    const raw = restarted.page.locator('.ep-detail-body').getByText('审批测试', { exact: false }).first()
    await raw.waitFor()
    await history.click()
    await raw.waitFor({ state: 'hidden' })
    await history.click()
    await raw.waitFor()
  }
  const history = await readFile(join(temp, 'codex', 'eadp', 'operations.jsonl'), 'utf8')
  assertNoCredentials(history)
  const stored = await readFile(join(temp, 'codex', 'eadp', 'connections.json'), 'utf8')
  assert.equal(JSON.parse(stored).connections[0].token, key)
  assert.ok([password, passwordHash, sid, account].every(secret => !stored.includes(secret)))
  assert.equal((await api(restarted, panelPath + '/logout', { environment: first })).status, 200)
  assert.equal((await api(restarted, panelPath + '/delete', { environment: first })).status, 200)
  assert.equal((await api(restarted, panelPath + '/state')).value.currentEnvironment, selected)
})
