import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createOperations } from '../lib/operations.mjs'
import { registerRoutes } from '../lib/routes.mjs'

const log = 'operations.jsonl'

function fixture(id, overrides = {}) {
  return {
    id, time: new Date(Date.UTC(2026, 11, 1, 10, 0, id)).toISOString(), environment: 'dev',
    command: 'eadp resource query feature', label: '查询功能项', kind: 'read', status: 'success',
    success: true, durationMs: 12, args: ['resource', 'query', 'feature'], output: '{"ok":true}',
    ...overrides,
  }
}

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-eadp-operations-'))
  t.after(async () => {
    await chmod(join(root, 'eadp'), 0o700).catch(() => {})
    await rm(root, { recursive: true, force: true })
  })
  return root
}

async function writeRecords(dir, records) {
  const store = createOperations({ dir })
  await store.load()
  for (const record of records) {
    store.add(record)
    await store.persist(record)
  }
  await store.flush()
  return store
}

test('appends operations to a private JSONL log and reads them back after restart', async t => {
  const dir = join(await workspace(t), 'eadp')
  const store = createOperations({ dir, capacity: 10 })
  await store.load()
  const running = fixture(1, { status: 'running', success: null, durationMs: undefined, output: undefined })
  store.add(running)
  assert.deepEqual(store.list().map(item => item.status), ['running'])
  running.status = 'success'
  running.success = true
  running.durationMs = 21
  running.output = '{"ok":true}'
  await store.persist(running)
  await store.flush()

  const file = join(dir, log)
  assert.equal((await readFile(file, 'utf8')).trim().split('\n').length, 1)
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  assert.equal((await stat(dir)).mode & 0o777, 0o700)

  const reopened = createOperations({ dir, capacity: 10 })
  await reopened.load()
  assert.deepEqual(reopened.list(), [running])
  assert.deepEqual(await reopened.get(1), running)
  assert.equal(reopened.maxId(), 1)
  assert.equal(reopened.degraded, false)
})

test('skips damaged JSONL lines instead of failing the whole log', async t => {
  const dir = join(await workspace(t), 'eadp')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, log), [
    JSON.stringify(fixture(1)),
    'not-json-at-all',
    '{"id":"oops"}',
    JSON.stringify({ id: 2, time: 'not-a-time' }),
    '',
    JSON.stringify(fixture(3, { kind: 'write' })),
  ].join('\n') + '\n')

  const store = createOperations({ dir })
  await store.load()
  assert.deepEqual(store.list().map(item => item.id), [3, 1])
  assert.deepEqual(await store.get(1), fixture(1))
  assert.equal(await store.get(2), undefined)
  assert.equal(store.degraded, false)
})

test('filters operations by kind and keeps the newest first', async t => {
  const dir = join(await workspace(t), 'eadp')
  await writeRecords(dir, [fixture(1), fixture(2, { kind: 'write' }), fixture(3, { kind: 'environment' })])

  const store = createOperations({ dir })
  await store.load()
  assert.deepEqual(store.list().map(item => item.id), [3, 2, 1])
  assert.deepEqual(store.list({ kind: 'write' }).map(item => item.id), [2])
  assert.deepEqual(store.list({ kind: 'missing' }), [])
})

test('filters operations by ISO time range and pages with limit and offset', async t => {
  const dir = join(await workspace(t), 'eadp')
  const records = [fixture(1), fixture(2), fixture(3)]
  await writeRecords(dir, records)

  const store = createOperations({ dir })
  await store.load()
  const second = Date.parse(records[1].time)
  assert.deepEqual(store.list({ from: second, to: second }).map(item => item.id), [2])
  assert.deepEqual(store.list({ from: second }).map(item => item.id), [3, 2])
  assert.deepEqual(store.list({ to: second }).map(item => item.id), [2, 1])
  assert.deepEqual(store.list({ from: second + 1 }).map(item => item.id), [3])
  assert.deepEqual(store.list({ limit: 1 }).map(item => item.id), [3])
  assert.deepEqual(store.list({ offset: 1, limit: 1 }).map(item => item.id), [2])
})

test('keeps only the newest operations when the log exceeds capacity', async t => {
  const dir = join(await workspace(t), 'eadp')
  await writeRecords(dir, [1, 2, 3, 4, 5].map(id => fixture(id)))

  const store = createOperations({ dir, capacity: 3 })
  await store.load()
  assert.deepEqual(store.list().map(item => item.id), [5, 4, 3])
  const lines = (await readFile(join(dir, log), 'utf8')).trim().split('\n')
  assert.equal(lines.length, 3)
  assert.deepEqual(lines.map(line => JSON.parse(line).id), [3, 4, 5])
  assert.equal(await store.get(1), undefined)
  assert.equal((await store.get(4)).id, 4)
  assert.equal(store.maxId(), 5)
})

test('degrades to memory when the log directory is not writable', async t => {
  if (process.getuid?.() === 0) return t.skip('root 用户无法用只读目录模拟写入失败')
  const dir = join(await workspace(t), 'eadp')
  await mkdir(dir, { recursive: true })
  await chmod(dir, 0o500)
  t.after(() => chmod(dir, 0o700).catch(() => {}))

  const store = createOperations({ dir })
  await store.load()
  const record = fixture(1)
  store.add(record)
  await store.persist(record)
  await store.flush()

  assert.equal(store.degraded, true)
  assert.equal(typeof store.failure, 'string')
  assert.deepEqual(store.list().map(item => item.id), [1])
  await assert.rejects(readFile(join(dir, log), 'utf8'), { code: 'ENOENT' })
})

test('resolves the log under DSH_HOME with private permissions', async t => {
  const root = await workspace(t)
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = root
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  })

  const store = createOperations()
  assert.equal(store.file, join(root, 'eadp', log))
  await store.load()
  const record = fixture(1)
  store.add(record)
  await store.persist(record)
  await store.flush()
  assert.equal(store.degraded, false)
  assert.equal((await stat(join(root, 'eadp'))).mode & 0o777, 0o700)
  assert.equal((await stat(store.file)).mode & 0o777, 0o600)
})

test('sidebar queries operations by kind and time and rejects invalid parameters in Chinese', async t => {
  const dir = join(await workspace(t), 'eadp')
  const records = [
    fixture(1, { time: '2026-12-01T10:00:00.000Z' }),
    fixture(2, { kind: 'write', time: '2026-12-01T11:00:00.000Z' }),
    fixture(3, { kind: 'write', time: '2026-12-01T12:00:00.000Z' }),
  ]
  await writeRecords(dir, records)
  const store = createOperations({ dir })
  await store.load()

  let registered
  registerRoutes({
    effect: register => register(),
    webServer: { register: route => { registered = route } },
  }, {
    state: () => ({ currentEnvironment: null }),
    operation: id => store.get(id),
    async operations(filters) {
      const found = store.list(filters)
      return { operations: found.map(({ args, output, ...summary }) => summary), count: found.length, persistDegraded: store.degraded }
    },
  })
  const server = createServer((req, res) => {
    const principal = { kind: req.headers['x-fixture-kind'] ?? 'owner' }
    return registered.handler(req, res, { principal })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port + registered.path
  const headers = { 'X-DSH-EADP': '1' }
  const query = path => fetch(url + path, { headers })

  const write = await (await query('/operations?kind=write&limit=1')).json()
  assert.equal(write.ok, true)
  assert.deepEqual(write.operations.map(item => item.id), [3])
  assert.equal(write.count, 1)
  assert.equal(write.limit, 1)
  assert.equal(write.offset, 0)
  assert.equal(write.persistDegraded, false)
  assert.equal('args' in write.operations[0], false)
  assert.equal('output' in write.operations[0], false)

  const ranged = await (await query('/operations?from=' + encodeURIComponent('2026-12-01T11:00:00.000Z') +
    '&to=' + encodeURIComponent('2026-12-01T12:00:00.000Z'))).json()
  assert.deepEqual(ranged.operations.map(item => item.id), [3, 2])
  const epoch = await (await query('/operations?from=' + Date.parse(records[0].time) +
    '&to=' + Date.parse(records[0].time))).json()
  assert.deepEqual(epoch.operations.map(item => item.id), [1])
  const paged = await (await query('/operations?offset=1&limit=1')).json()
  assert.deepEqual(paged.operations.map(item => item.id), [2])

  const badTime = await query('/operations?from=yesterday')
  assert.equal(badTime.status, 400)
  assert.match((await badTime.json()).error, /ISO 时间/)
  const badTo = await query('/operations?to=2026-13-01T00:00:00Z')
  assert.equal(badTo.status, 400)
  const badLimit = await query('/operations?limit=0')
  assert.equal(badLimit.status, 400)
  assert.match((await badLimit.json()).error, /1 到 200/)
  const badOffset = await query('/operations?offset=-1')
  assert.equal(badOffset.status, 400)
  assert.match((await badOffset.json()).error, /非负整数/)

  const detail = await (await query('/operations/1')).json()
  assert.equal(detail.operation.id, 1)
  assert.equal(detail.operation.output, '{"ok":true}')
  assert.equal((await fetch(url + '/operations/1', { headers: { ...headers, 'x-fixture-kind': 'remote' } })).status, 403)
})
