import assert from 'node:assert/strict'
import test from 'node:test'

// 客户端模块由宿主的 window.__ModuleLoader__ 接住再实例化；这里用同样的入口拿到被测纯函数。
let definition
globalThis.window = { __ModuleLoader__: { load: value => { definition = value } } }
await import('../client/index.js')

const plugin = definition.factory(name => {
  assert.equal(name, 'react', '客户端模块只依赖宿主注入的 react')
  return { createElement() {} }
})
const prettyOutput = plugin.prettyOutput

test('client module registers as dsh-eadp-manager and exposes the sidebar pretty printer', () => {
  assert.equal(definition.id, 'dsh-eadp-manager')
  assert.equal(plugin.name, 'dsh-eadp-manager/client')
  assert.equal(typeof plugin.apply, 'function')
  assert.equal(typeof prettyOutput, 'function')
})

test('empty and running output falls back to placeholder copy', () => {
  for (const empty of [undefined, null, '']) assert.equal(prettyOutput(empty, 'running'), '执行中…')
  assert.equal(prettyOutput(' \n\t', 'running'), '执行中…')
  for (const empty of [undefined, null, '']) assert.equal(prettyOutput(empty, 'success'), '暂无输出。')
  assert.equal(prettyOutput('   ', 'error'), '暂无输出。')
})

test('a whole JSON document is reformatted with two-space indentation', () => {
  assert.equal(prettyOutput('{"success":true,"data":[1,{"name":"中文"}]}', 'success'), [
    '{', '  "success": true,', '  "data": [', '    1,', '    {', '      "name": "中文"', '    }', '  ]', '}',
  ].join('\n'))
  assert.equal(prettyOutput('  [1,2]  ', 'success'), '[\n  1,\n  2\n]')
  assert.equal(prettyOutput('{}', 'success'), '{}')
  const once = prettyOutput('{"a":1}', 'success')
  assert.equal(prettyOutput(once, 'success'), once)
})

test('mixed output expands only standalone JSON lines and keeps the rest verbatim', () => {
  const text = [
    'eadp 退出码 1',
    '{"success":false,"code":"INVALID_ENV"}',
    '  {"nested":1}',
    '不是 JSON {oops}',
    '[1,2]',
    '[其余输出已省略]',
  ].join('\n')
  assert.equal(prettyOutput(text, 'error'), [
    'eadp 退出码 1',
    '{',
    '  "success": false,',
    '  "code": "INVALID_ENV"',
    '}',
    '{',
    '  "nested": 1',
    '}',
    '不是 JSON {oops}',
    '[',
    '  1,',
    '  2',
    ']',
    '[其余输出已省略]',
  ].join('\n'))
})

test('scalars, plain text and broken JSON stay verbatim', () => {
  for (const text of ['123', 'true', 'null', '"quoted"', 'eadp 已完成。', '{not json}', '{"a":1', '{"id":99999999999999999999}']) {
    assert.equal(prettyOutput(text, 'success'), text)
  }
})

test('oversized output degrades to the original text instead of exploding', () => {
  const plain = 'x'.repeat(30_000)
  assert.equal(prettyOutput(plain, 'success'), plain)
  const deep = '['.repeat(200) + '1' + ']'.repeat(200)
  assert.equal(prettyOutput(deep, 'success'), deep)
  const manyLines = Array.from({ length: 601 }, () => '{"i":1}').join('\n')
  assert.equal(prettyOutput(manyLines, 'success'), manyLines)
})
