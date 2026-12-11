const local = new Set([
  'env list', 'resource inspect', 'resource validate', 'resource contract-path',
  'bpm inspect', 'bpm graph guide', 'bpm graph nodes', 'bpm graph layout',
])
const latestReads = [
  'bpm graph executors', 'bpm test flows', 'bpm test plan', 'bpm test run', 'bpm test cover',
  'position list', 'position members',
]
const latestPreviews = [
  'bpm publish', 'bpm repair', 'position assign', 'position revoke',
  'permission apply functional-role-group', 'permission apply authorize-entity-type',
  'permission apply data-authorize-type', 'permission apply data-role-group',
  'permission revoke feature', 'permission revoke data',
]
const remote = new Set([
  'resource query', 'resource detail', 'resource compare',
  'permission inspect functional', 'permission inspect data', 'permission inspect users', 'permission verify',
  'bpm graph conditions', 'bpm graph expression', 'bpm graph resolve-executor', 'bpm graph validate', 'bpm graph diff',
  'trans inspect', ...latestReads,
])
const preview = new Set([
  'resource write', 'resource sync', 'menu create', 'bpm configure', 'bpm graph import',
  'trans publish', 'trans freeze',
  'permission apply feature', 'permission apply feature-group', 'permission apply functional-role', 'permission apply data-role',
  'permission assign permission', 'permission assign feature', 'permission assign data', 'permission assign role',
  'permission revoke role', ...latestPreviews,
])
const groupsWithHelp = new Set([
  'env', 'resource', 'permission', 'permission inspect', 'permission apply',
  'permission assign', 'permission revoke', 'menu', 'bpm', 'bpm graph', 'bpm test', 'position', 'trans',
])

const commandLabels = new Map(Object.entries({
  env: '环境', resource: '资源', permission: '权限', menu: '菜单', bpm: '流程', position: '岗位', trans: 'EAI 事务',
  'permission inspect': '权限查询', 'permission apply': '权限配置', 'permission assign': '权限分配',
  'permission revoke': '权限撤销', 'bpm graph': '流程图',
  'env list': '查看环境列表',
  'resource inspect': '查看可操作项',
  'resource validate': '校验资源配置',
  'resource contract-path': '查看资源契约路径',
  'resource query': '查询', 'resource detail': '详情', 'resource compare': '比较',
  'resource write': '写入', 'resource sync': '同步',
  'permission inspect functional': '查询功能权限',
  'permission inspect data': '查询数据权限',
  'permission inspect users': '查询用户权限',
  'permission verify': '验证权限',
  'permission apply feature': '配置功能项',
  'permission apply feature-group': '配置功能组',
  'permission apply functional-role-group': '配置功能角色组',
  'permission apply functional-role': '配置功能角色',
  'permission apply authorize-entity-type': '配置权限对象类型',
  'permission apply data-authorize-type': '配置数据权限类型',
  'permission apply data-role-group': '配置数据角色组',
  'permission apply data-role': '配置数据角色',
  'permission assign permission': '分配权限',
  'permission assign feature': '分配功能权限',
  'permission assign data': '分配数据权限',
  'permission assign role': '分配角色',
  'permission revoke role': '撤销角色',
  'permission revoke feature': '撤销功能权限',
  'permission revoke data': '撤销数据权限',
  'menu create': '创建菜单',
  'bpm inspect': '查看流程能力',
  'bpm configure': '配置流程',
  'bpm graph guide': '查看流程图指南',
  'bpm graph nodes': '查看流程图节点',
  'bpm graph layout': '排版流程图',
  'bpm graph conditions': '查看流程条件',
  'bpm graph expression': '生成流程表达式',
  'bpm graph resolve-executor': '解析流程执行人',
  'bpm graph executors': '查看审批节点执行人',
  'bpm graph validate': '校验流程图',
  'bpm graph diff': '比较流程图',
  'bpm graph import': '导入流程图',
  'bpm test flows': '查找可测试流程',
  'bpm test plan': '生成流程测试条件',
  'bpm test run': '预测流程路径和审批人',
  'bpm test cover': '检查流程分支覆盖',
  'bpm publish': '发布流程',
  'bpm repair': '修复流程',
  'position list': '查询组织岗位',
  'position members': '查询岗位成员',
  'position assign': '分配岗位成员',
  'position revoke': '撤销岗位成员',
  'trans inspect': '查看 EAI 事务配置',
  'trans publish': '发布 EAI 事务',
  'trans freeze': '冻结 EAI 事务',
  rollback: '回滚变更',
}))

const resourceLabels = new Map(Object.entries({
  'app-module': '应用模块', bpm: '流程配置', 'bpm-flow-graph': '流程图',
  'bpm-migration': '流程迁移', employee: '员工', feature: '功能项', 'feature-group': '功能组',
  menu: '菜单', 'serial-number': '流水号', trans: 'EAI 事务', 'trans-group': 'EAI 事务组',
  'basic-notification-template': '消息模板', 'basic-notification-group': '通知群组',
  'basic-warning-config': '预警配置', 'basic-scheduled-job': '定时任务', 'basic-tenant': '租户管理',
  'basic-authorization-object': '权限对象', 'basic-data-authorization-type': '数据权限类型',
  'authorize-entity-type': '权限对象类型', 'data-authorize-type': '数据权限类型',
  'feature-role-group': '功能角色组', 'data-role-group': '数据角色组',
  organization: '组织机构', position: '组织岗位',
}))

const resourceGroups = new Map([
  ['后台配置', ['app-module', 'feature', 'feature-group', 'menu', 'serial-number', 'basic-tenant',
    'basic-authorization-object', 'basic-data-authorization-type']],
  ['权限管理', ['authorize-entity-type', 'data-authorize-type', 'feature-role-group', 'data-role-group']],
  ['消息通知', ['basic-notification-template', 'basic-notification-group', 'basic-warning-config']],
  ['组织人员', ['employee', 'organization', 'position']],
  ['定时任务', ['basic-scheduled-job']],
  ['流程', ['bpm', 'bpm-flow-graph', 'bpm-migration']],
  ['EAI', ['trans', 'trans-group']],
])

const dedicatedCapabilities = [
  ['后台配置', '菜单创建', key => key === 'menu create'],
  ['权限管理', '权限查询与验证', key => key.startsWith('permission inspect ') || key === 'permission verify'],
  ['权限管理', '权限配置', key => key.startsWith('permission apply ')],
  ['权限管理', '权限分配与撤销', key => key.startsWith('permission assign ') || key.startsWith('permission revoke ')],
  ['组织人员', '岗位及人员分配', key => key.startsWith('position ')],
  ['流程', '流程基础设置', key => key === 'bpm inspect' || key === 'bpm configure'],
  ['流程', '流程图工具', key => key.startsWith('bpm graph ')],
  ['流程', '流程路径与覆盖测试', key => key.startsWith('bpm test ')],
  ['流程', '流程发布与修复', key => key === 'bpm publish' || key === 'bpm repair'],
  ['EAI', '事务与通道操作', key => key.startsWith('trans ')],
  ['维护', '回滚变更', key => key === 'rollback'],
]

export function describeCapabilities(entries, cliVersion) {
  const scopes = { global: '全局环境', 'non-global': '租户环境' }
  const catalog = entries.map(({ name, title, capabilities, tenant }) => {
    const group = [...resourceGroups].find(([, names]) => names.includes(name))?.[0] ?? '其他资源'
    const { label, actionLabels } = describeResource(name, capabilities)
    return { name, label: title || label, group, actions: capabilities, actionLabels, scope: scopes[tenant?.policy] }
  })
  const [major, minor, patch] = String(cliVersion ?? '').split('.').map(part => Number.parseInt(part, 10))
  const supportsLatest = major > 0 || (major === 0 && (minor > 13 || (minor === 13 && patch >= 24)))
  const commands = [...local, ...remote, ...preview, 'rollback'].filter(key =>
    supportsLatest || (!latestReads.includes(key) && !latestPreviews.includes(key)))
  for (const [group, label, match] of dedicatedCapabilities) {
    const actions = commands.filter(match)
    if (!actions.length) continue
    catalog.push({
      name: 'command:' + actions[0], label, group, actions,
      actionLabels: actions.map(action => commandLabels.get(action)),
    })
  }
  const groupOrder = ['后台配置', '消息通知', '权限管理', '组织人员', '定时任务', '流程', 'EAI', '维护', '其他资源']
  return catalog.sort((a, b) => groupOrder.indexOf(a.group) - groupOrder.indexOf(b.group))
}

export function describeResource(name, actions) {
  return {
    label: resourceLabels.get(name) ?? name,
    actionLabels: actions?.map(action => commandLabels.get('resource ' + action) ?? action),
  }
}

export function describeCommand(command, args) {
  const { key } = command
  if (key === '-V' || key === '--version') return { label: '查看 CLI 版本', kind: 'help' }
  if (key === '-h' || key === '--help') return { label: '查看 CLI 帮助', kind: 'help' }
  const action = commandLabels.get(key) ?? 'EADP 操作'
  const resource = key.startsWith('resource ') && ['query', 'detail', 'compare', 'write', 'sync'].includes(args[1])
    ? resourceLabels.get(args[2]) ?? '资源'
    : ''
  const label = resource && key === 'resource detail' ? '查看' + resource + '详情' : action + resource
  if (command.local && ['--help', '-h'].includes(args.at(-1))) {
    return { label: '查看帮助 · ' + label, kind: 'help' }
  }
  if (command.write) return { label, kind: 'write' }
  if (command.batch) return { label: '查询流程发布进度', kind: 'read' }
  if (preview.has(key)) return { label: '预览 · ' + label, kind: 'preview' }
  return { label, kind: 'read' }
}

function option(args, flag) {
  const found = []
  args.forEach((arg, index) => {
    if (arg === flag) found.push(args[index + 1])
    if (arg.startsWith(flag + '=')) found.push(arg.slice(flag.length + 1))
  })
  if (found.length > 1 || found.some(value => !value || value.startsWith('-'))) {
    throw new Error(flag + ' 需要一个值，且只能指定一次。')
  }
  return found[0]
}

export function inspectCommand(args) {
  if (!Array.isArray(args) || args.length === 0 || args.length > 100 ||
      args.some(arg => typeof arg !== 'string' || !arg || arg.length > 64_000 || arg.includes('\0') || arg === '--')) {
    throw new Error('请提供有效的 EADP 参数数组，每个参数单独占一项。')
  }
  if (args.length === 1 && ['--help', '-h', '--version', '-V'].includes(args[0])) {
    return { key: args[0], local: true }
  }
  const nested = (args[0] === 'permission' && ['inspect', 'apply', 'assign', 'revoke'].includes(args[1])) ||
    (args[0] === 'bpm' && ['graph', 'test'].includes(args[1]))
  const commandLength = args[0] === 'rollback' ? 1 : nested ? 3 : 2
  const key = args.slice(0, commandLength).join(' ')
  const help = args.at(-1) === '--help' || args.at(-1) === '-h'
  if (help && args.length <= 3 && groupsWithHelp.has(args.slice(0, -1).join(' '))) {
    return { key: args.slice(0, -1).join(' '), local: true }
  }
  if (!local.has(key) && !remote.has(key) && !preview.has(key) && key !== 'rollback') {
    throw new Error('插件未开放这条 EADP 命令。使用 ["--help"]、["resource","inspect"] 或已支持的命令帮助。')
  }
  const apply = args.some(arg => arg === '--apply' || arg.startsWith('--apply='))
  if ((apply && !preview.has(key)) || args.some(arg => /^--(?:write|out|token|token-env|url)(?:=|$)/.test(arg))) {
    throw new Error('该参数不适用于此操作。请在 EADP 侧栏管理登录和环境。')
  }
  if (help && !apply) return { key, local: true }
  const pair = key === 'resource compare' || key === 'resource sync'
  const environment = option(args, '--env')
  const source = option(args, '--source')
  const target = option(args, '--target')
  if ((pair && (!source || !target || source === target || environment)) || (!pair && (source || target))) {
    throw new Error('跨环境比较和同步须分别指定不同的 --source 和 --target。')
  }
  const batch = key === 'bpm publish' ? option(args, '--batch') : undefined
  if (batch && apply) throw new Error('查询流程发布批次时请去掉 --apply。')
  let timeoutMs
  if (apply && (key === 'bpm publish' || key === 'bpm repair')) {
    const seconds = Number(option(args, '--publish-timeout') ?? 300)
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) {
      throw new Error('--publish-timeout 必须是 1 到 3600 之间的整数秒。')
    }
    // The CLI waits for the batch and still needs time for planning and readback.
    timeoutMs = seconds * 1000 + 120_000
  }
  return { key, local: local.has(key), write: key === 'rollback' || apply, environment, source, target, pair, batch, timeoutMs }
}
