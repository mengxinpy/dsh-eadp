import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { shanghaiDate } from '../lib/auth.mjs'
import { createKeychain } from '../lib/connections.mjs'

test('macOS Keychain restores the connection without a password or a new login', { skip: process.platform !== 'darwin' }, async t => {
  const scope = 'eadp-test-' + randomUUID()
  const store = createKeychain(scope)
  t.after(() => store.save([], null))
  assert.deepEqual(await store.load(), { connections: [], currentEnvironment: null })
  const connection = {
    environment: 'dev', baseUrl: 'https://dev.example.test', tenantCode: 'global',
    expiresOn: shanghaiDate(7), tokenEnv: 'DSH_EADP_' + 'A'.repeat(32), token: 'sk-fixture',
  }
  await store.save([connection], 'dev')
  const reopened = createKeychain(scope)
  assert.deepEqual(await reopened.load(), { version: 1, currentEnvironment: 'dev', connections: [connection] })
  await store.save([{ ...connection, expiresOn: shanghaiDate(2), token: 'sk-replacement' }], 'dev')
  assert.equal((await reopened.load()).connections[0].token, 'sk-replacement')
  const saved = { environment: 'saved', baseUrl: 'https://saved.example.test' }
  await reopened.save([saved], 'saved')
  assert.deepEqual(await store.load(), { version: 1, currentEnvironment: 'saved', connections: [saved] })
  await reopened.save([], null)
  assert.deepEqual(await store.load(), { connections: [], currentEnvironment: null })
})

test('accepts pre-0.2.1 connections without an admin type and rejects unknown values', {
  skip: process.platform !== 'darwin',
}, async t => {
  const scope = 'eadp-test-' + randomUUID()
  const store = createKeychain(scope)
  t.after(() => store.save([], null))
  const legacy = {
    environment: 'legacy', baseUrl: 'https://legacy.example.test', tenantCode: 'global',
    expiresOn: shanghaiDate(7), tokenEnv: 'DSH_EADP_' + 'B'.repeat(32), token: 'sk-legacy',
  }
  await store.save([legacy], 'legacy')
  const restored = await createKeychain(scope).load()
  assert.deepEqual(restored.connections, [legacy])
  assert.equal('adminType' in restored.connections[0], false)
  await store.save([{ ...legacy, adminType: 'GlobalAdmin' }], 'legacy')
  assert.equal((await store.load()).connections[0].adminType, 'GlobalAdmin')
  await store.save([{ ...legacy, adminType: 'SuperAdmin' }], 'legacy')
  await assert.rejects(store.load(), /格式无效/)
})
