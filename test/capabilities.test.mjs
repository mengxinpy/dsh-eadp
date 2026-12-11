import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { describeCapabilities, inspectCommand } from '../lib/commands.mjs'
import { createContractSync } from '../lib/resource-contracts.mjs'

test('the catalog includes dynamic resource capabilities and permitted specialist commands', () => {
  const entries = describeCapabilities([
    { name: 'basic-notification-template', title: '消息模板', capabilities: ['query', 'detail'], tenant: { policy: 'non-global' } },
    { name: 'local-extension', title: '本地扩展', capabilities: ['query'] },
  ])
  const template = entries.find(item => item.name === 'basic-notification-template')
  assert.equal(template.group, '消息通知')
  assert.equal(template.scope, '租户环境')
  assert.deepEqual(template.actionLabels, ['查询', '详情'])
  assert.equal(entries.find(item => item.name === 'local-extension').label, '本地扩展')
  for (const [group, example] of [
    ['权限管理', 'permission assign role'], ['后台配置', 'menu create'],
    ['流程', 'bpm graph import'], ['EAI', 'trans publish'], ['维护', 'rollback'],
  ]) {
    assert.ok(entries.some(item => item.group === group && item.actions.includes(example)))
    assert.doesNotThrow(() => inspectCommand(example.split(' ')))
  }
})

test('the catalog exposes the new BPM and position commands with the updated CLI', () => {
  const entries = [{ name: 'position', capabilities: ['query'], tenant: { policy: 'non-global' } }]
  const current = describeCapabilities(entries, '0.13.24')
  const old = describeCapabilities(entries, '0.13.5')
  for (const [group, command] of [
    ['组织人员', 'position list'], ['流程', 'bpm test cover'], ['流程', 'bpm repair'],
    ['权限管理', 'permission apply data-role-group'],
  ]) {
    assert.ok(current.some(item => item.group === group && item.actions.includes(command)))
    assert.ok(!old.some(item => item.actions.includes(command)))
  }
  assert.equal(current.find(item => item.name === 'position').group, '组织人员')
  assert.ok(old.some(item => item.actions.includes('menu create')))
})

test('bundled and local contracts are merged in the private runtime directory', t => {
  const dir = mkdtempSync(join(tmpdir(), 'eadp-catalog-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const config = join(dir, 'runtime')
  const local = join(dir, 'local')
  const sync = createContractSync(config, local)
  const file = 'basic-notification-template.resource.yaml'
  const bundled = join(config, 'contracts', file)
  sync()
  assert.match(readFileSync(bundled, 'utf8'), /contentTemplate\/findAll/)
  mkdirSync(join(local, 'contracts'), { recursive: true })
  const custom = join(local, 'contracts', file)
  writeFileSync(custom, 'local version')
  sync()
  assert.equal(readFileSync(bundled, 'utf8'), 'local version')
  const external = 'external.resource.yaml'
  writeFileSync(join(local, 'contracts', external), 'local resource')
  sync()
  assert.equal(readFileSync(join(config, 'contracts', external), 'utf8'), 'local resource')
  rmSync(custom)
  rmSync(join(local, 'contracts', external))
  sync()
  assert.match(readFileSync(bundled, 'utf8'), /contentTemplate\/findAll/)
  assert.throws(() => readFileSync(join(config, 'contracts', external)), { code: 'ENOENT' })
})
