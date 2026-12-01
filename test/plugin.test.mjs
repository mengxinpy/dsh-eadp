import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { describeCommand, describeResource, inspectCommand } from '../lib/commands.mjs'
import { registerRoutes } from '../lib/routes.mjs'

test('protects CLI mutations while preserving previews and scoped comparisons', () => {
  assert.equal(inspectCommand(['resource', 'write', 'feature']).write, false)
  assert.equal(inspectCommand(['resource', 'write', 'feature', '--apply']).write, true)
  assert.equal(inspectCommand(['rollback', 'op-id']).write, true)
  assert.equal(inspectCommand(['rollback', '--help']).local, true)
  assert.equal(inspectCommand(['resource', 'query', 'app-module', '--help']).local, true)
  assert.equal(inspectCommand(['bpm', 'graph', 'layout', '--check']).local, true)
  assert.throws(() => inspectCommand(['bpm', 'graph', 'layout', '--write']), /不适用/)
  assert.throws(() => inspectCommand(['env', 'add', 'test']), /未开放/)
  assert.throws(() => inspectCommand(['resource', 'compare', 'feature', '--source', 'dev', '--target', 'dev']), /不同/)
  assert.throws(() => inspectCommand(['resource', 'sync', 'feature', '--source', 'dev']), /不同/)
  assert.throws(() => inspectCommand(['resource', 'query', 'feature', '--env=dev', '--env=test']), /一次/)
  assert.deepEqual(inspectCommand(['resource', 'compare', 'feature', '--source=dev', '--target', 'test']).target, 'test')
})

test('labels EADP queries, previews and approved writes in Chinese', () => {
  const describe = (...args) => describeCommand(inspectCommand(args), args)
  assert.deepEqual(describe('resource', 'query', 'employee', '--count'), { label: '查询员工', kind: 'read' })
  assert.deepEqual(describe('resource', 'detail', 'feature'), { label: '查看功能项详情', kind: 'read' })
  assert.deepEqual(describe('resource', 'write', 'app-module'), { label: '预览 · 写入应用模块', kind: 'preview' })
  assert.deepEqual(describe('resource', 'write', 'app-module', '--apply'), { label: '写入应用模块', kind: 'write' })
  assert.deepEqual(describe('permission', 'inspect', '--help'), { label: '查看帮助 · 权限查询', kind: 'help' })
  assert.deepEqual(describe('rollback', 'operation-id'), { label: '回滚变更', kind: 'write' })
  assert.deepEqual(describeResource('app-module', ['query', 'detail', 'sync']), {
    label: '应用模块', actionLabels: ['查询', '详情', '同步'],
  })
  assert.equal(describeResource('new-resource', []).label, 'new-resource')
})

test('sidebar routes require the authenticated owner and reject cross-origin changes', async t => {
  let registered
  let selected
  registerRoutes({
    effect: register => register(),
    webServer: { register: route => { registered = route } },
  }, {
    state: () => ({ currentEnvironment: selected ?? null }),
    select: environment => { selected = environment },
    operation: id => id === 3 ? { id, output: 'fixture result' } : undefined,
  })
  assert.equal(registered.auth, 'required')
  const server = createServer((req, res) => {
    const principal = { kind: req.headers['x-fixture-kind'] ?? 'owner' }
    return registered.handler(req, res, { principal })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  const url = origin + registered.path
  const headers = { 'X-DSH-EADP': '1', 'Content-Type': 'application/json' }
  const body = JSON.stringify({ environment: 'dev' })
  assert.equal((await fetch(url + '/state')).status, 403)
  assert.equal((await fetch(url + '/state', { headers: { ...headers, 'x-fixture-kind': 'remote' } })).status, 403)
  assert.equal((await fetch(url + '/select', {
    method: 'POST', body, headers: { ...headers, origin: 'https://untrusted.example' },
  })).status, 403)
  assert.equal(selected, undefined)
  assert.equal((await fetch(url + '/select', { method: 'POST', body, headers })).status, 200)
  assert.deepEqual(await (await fetch(url + '/state', { headers })).json(), { currentEnvironment: 'dev' })
  assert.equal((await fetch(url + '/operations/3', { headers: { ...headers, 'x-fixture-kind': 'remote' } })).status, 403)
  assert.deepEqual(await (await fetch(url + '/operations/3', { headers })).json(), {
    operation: { id: 3, output: 'fixture result' },
  })
  assert.equal((await fetch(url + '/operations/4', { headers })).status, 404)
})

test('sidebar submits credentials once and resumes login with a short-lived challenge ID', async t => {
  let registered
  const challenge = { mode: 'tenant', message: '请输入租户代码。' }
  const credentials = { address: 'eadp.example.test', account: 'fixture', password: 'fixture-password', expiresOn: '2030-01-01' }
  registerRoutes({
    effect: register => register(),
    webServer: { register: route => { registered = route } },
  }, {
    async connect(input, ask) {
      assert.deepEqual(input, credentials)
      assert.deepEqual(await ask(challenge), { value: 'global' })
      assert.deepEqual(await ask({ mode: 'sms', message: '请输入验证码。' }), { value: '123456' })
    },
  })
  const server = createServer((req, res) => registered.handler(req, res, { principal: { kind: 'owner' } }))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port + registered.path
  const post = (path, body) => fetch(url + path, {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'X-DSH-EADP': '1', 'Content-Type': 'application/json' },
  })
  const first = await (await post('/login', credentials)).json()
  assert.equal(first.ok, true)
  assert.deepEqual(first.challenge, challenge)
  assert.ok(!JSON.stringify(first).includes(credentials.password))
  assert.equal((await post('/login/answer', { id: 'unrelated', value: 'global' })).status, 400)
  const second = await (await post('/login/answer', { id: first.id, value: 'global' })).json()
  assert.equal(second.challenge.mode, 'sms')
  assert.deepEqual(await (await post('/login/answer', { id: second.id, value: '123456' })).json(), { ok: true })
  assert.equal((await post('/login/answer', { id: first.id, value: 'global' })).status, 400)
})
