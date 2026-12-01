import assert from 'node:assert/strict'
import test from 'node:test'
import { describeResult, resultCard } from '../lib/result-view.mjs'

const describe = (payload, context) => describeResult(JSON.stringify(payload), context)

test('a resource query separates returned rows from the total and limits the preview', () => {
  const items = Array.from({ length: 9 }, (_, index) => ({ id: 'id-' + index, code: 'A' + index, name: '模块 ' + index }))
  const result = describe({ kind: 'eadp.resource.query.v1', total: 47, items })
  assert.equal(result.title, '返回 9 条记录')
  assert.deepEqual(result.fields, [['匹配总数', '47']])
  assert.deepEqual(result.table.columns, ['名称', '编码', 'ID'])
  assert.deepEqual(result.table.rows[0], ['模块 0', 'A0', 'id-0'])
  assert.equal(result.table.rows.length, 6)
  assert.equal(result.table.remaining, 3)
  assert.equal(describe({ kind: 'eadp.resource.query.v1', items: [], total: 0 }).table, undefined)
})

test('count, detail and generic responses use actual returned values', () => {
  assert.deepEqual(describe({ kind: 'eadp.resource.count.v1', count: 0 }), { title: '共 0 条记录', fields: [] })
  assert.equal(describe({ kind: 'eadp.resource.detail.v1', item: null }).title, '未找到匹配的记录')
  assert.deepEqual(describe({ kind: 'eadp.resource.detail.v1', item: { enabled: false, name: '模块' } }).fields,
    [['名称', '模块'], ['已启用', '否']])
  assert.deepEqual(describe({ kind: 'eadp.permission.functional.inspect.v1', roles: [{}], features: [] }).fields,
    [['角色', '1 项'], ['功能项', '0 项']])
  const wrapped = describe({ success: true, data: { total: 15, list: [{ name: '模块' }] } })
  assert.equal(wrapped.title, '返回 1 条记录')
  assert.deepEqual(wrapped.fields, [])
  assert.deepEqual(wrapped.table.rows, [['模块']])
})

test('change sets distinguish previews, differences and applied changes', () => {
  const plan = {
    kind: 'eadp.resource.change-set.v1',
    summary: { create: 2, unchanged: 1, blocked: 1 },
    changes: [{ action: 'create', key: 'A1' }, { action: 'blocked', key: 'A2' }],
    applied: false, verified: true, skippedBlocked: 1,
  }
  const preview = describe(plan, { kind: 'preview' })
  assert.equal(preview.title, '变更预览')
  assert.deepEqual(preview.fields, [['新增', '2'], ['无变化', '1'], ['受阻', '1']])
  assert.deepEqual(preview.table.rows, [['新增', 'A1'], ['受阻', 'A2']])
  assert.equal(describe(plan, { kind: 'read' }).title, '差异概览')
  const applied = describe({ ...plan, applied: true }, { kind: 'write' })
  assert.equal(applied.title, '写入结果')
  assert.ok(applied.fields.some(([key, value]) => key === '已写入' && value === '是'))
  assert.ok(applied.fields.some(([key, value]) => key === '跳过受阻项' && value === '1'))
})

test('known NDJSON forms and CLI errors display gracefully, with a text fallback', () => {
  const ndjson = [
    { type: 'meta', kind: 'eadp.resource.query.v1', schema: ['name', 'code'], total: 5, count: 1 },
    { type: 'row', v: ['模块一', 'A1'] },
  ].map(item => JSON.stringify(item)).join('\n')
  assert.deepEqual(describeResult(ndjson).table.rows, [['模块一', 'A1']])
  assert.equal(describeResult(ndjson + '\n{"type":"row"'), undefined)
  const error = 'eadp 退出码 1。\nstderr:\n{"success":false,"code":"EXAMPLE_ERROR","message":"找不到资源"}'
  assert.deepEqual(describeResult(error, { status: 'error' }), {
    title: '找不到资源', fields: [['错误代码', 'EXAMPLE_ERROR']],
  })
  assert.equal(describeResult('Usage: eadp\n  --help'), undefined)
  assert.equal(describeResult('{"data":'), undefined)
  assert.equal(describeResult('{"id":99999999999999999999}').fields[0][1], '见原始输出')
})

test('DSH can display a short text card while the tool result stays JSON', () => {
  const raw = '{"kind":"eadp.resource.count.v1","count":12}'
  assert.deepEqual(resultCard(raw), { card: 'generic', content: [{ type: 'text', text: '共 12 条记录' }] })
  assert.equal(JSON.parse(raw).count, 12)
})
