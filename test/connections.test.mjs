import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { shanghaiDate } from '../lib/auth.mjs'
import { createConnectionStore } from '../lib/connections.mjs'

test('the local profile restores and replaces a Key without saving the login password', async t => {
  const scope = await mkdtemp(join(tmpdir(), 'eadp-connection-'))
  const store = createConnectionStore(scope)
  t.after(() => rm(scope, { recursive: true, force: true }))
  const directory = join(scope, 'eadp')
  const file = join(directory, 'connections.json')
  assert.deepEqual(await store.load(), { connections: [], currentEnvironment: null })
  const connection = {
    environment: 'dev', baseUrl: 'https://dev.example.test', tenantCode: 'global',
    expiresOn: shanghaiDate(7), tokenEnv: 'DSH_EADP_' + 'A'.repeat(32), token: 'sk-fixture',
  }
  await store.save([{ ...connection, password: 'fixture-password', sessionId: 'fixture-session' }], 'dev')
  const reopened = createConnectionStore(scope)
  assert.deepEqual(await reopened.load(), { version: 1, currentEnvironment: 'dev', connections: [connection] })
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).connections, [connection])
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600)
  assert.deepEqual(await createConnectionStore(join(scope, 'another-profile')).load(), { connections: [], currentEnvironment: null })
  await store.save([{ ...connection, expiresOn: shanghaiDate(2), token: 'sk-replacement' }], 'dev')
  assert.equal((await reopened.load()).connections[0].token, 'sk-replacement')
  const saved = { environment: 'saved', baseUrl: 'https://saved.example.test' }
  await reopened.save([saved], 'saved')
  assert.deepEqual(await store.load(), { version: 1, currentEnvironment: 'saved', connections: [saved] })
  await reopened.save([], null)
  assert.deepEqual(await store.load(), { version: 1, connections: [], currentEnvironment: null })
  assert.deepEqual(await readdir(directory), ['connections.json'])
})

test('the local store accepts legacy record fields and preserves valid data on a failed save', async t => {
  const scope = await mkdtemp(join(tmpdir(), 'eadp-connection-'))
  const store = createConnectionStore(scope)
  t.after(() => rm(scope, { recursive: true, force: true }))
  const legacy = {
    environment: 'legacy', baseUrl: 'https://legacy.example.test', tenantCode: 'global',
    expiresOn: shanghaiDate(7), tokenEnv: 'DSH_EADP_' + 'B'.repeat(32), token: 'sk-legacy',
  }
  await store.save([legacy], 'legacy')
  const restored = await createConnectionStore(scope).load()
  assert.deepEqual(restored.connections, [legacy])
  assert.equal('adminType' in restored.connections[0], false)
  await store.save([{ ...legacy, adminType: 'GlobalAdmin' }], 'legacy')
  assert.equal((await store.load()).connections[0].adminType, 'GlobalAdmin')
  await assert.rejects(store.save([{ ...legacy, adminType: 'SuperAdmin' }], 'legacy'), /无法保存/)
  await assert.rejects(store.save([legacy], 'legacy', AbortSignal.abort()), { name: 'AbortError' })
  assert.equal((await store.load()).connections[0].adminType, 'GlobalAdmin')
  await writeFile(join(scope, 'eadp', 'connections.json'), '{"version":1,"connections":null}')
  await assert.rejects(store.load(), /格式无效/)
})
