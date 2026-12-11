const maxFields = 10
const maxRows = 6
const maxColumns = 4
const labels = new Map(Object.entries({
  name: '名称', employeeName: '姓名', userName: '用户名', code: '编码', key: '标识', id: 'ID',
  title: '标题', description: '说明',
  action: '操作', status: '状态', count: '数量', total: '总数', resource: '资源',
  environment: '环境', sourceEnvironment: '源环境', targetEnvironment: '目标环境',
  tenantCode: '租户', enabled: '已启用', rank: '排序', records: '记录', items: '记录',
  appModules: '应用模块', featureTypes: '功能类型', features: '功能项', menus: '菜单',
  roleGroups: '角色组', roles: '角色', users: '用户', nodes: '节点', edges: '连线',
  conditions: '条件', resources: '资源', changes: '变更', issues: '问题', warnings: '警告',
  create: '新增', update: '更新', delete: '删除', unchanged: '无变化', blocked: '受阻',
  applied: '已写入', verified: '验证通过', valid: '校验通过', rolledBack: '已回滚',
  alreadyAbsent: '原记录已不存在', skippedBlocked: '跳过受阻项', operationId: '操作编号',
  positions: '岗位', flows: '流程定义', batchId: '发布批次', successCount: '成功数',
  failCount: '失败数', totalCount: '批次总数', schedule: '进度', written: '已保存草稿数',
  nodeName: '节点', jsonPath: 'JSON 路径', expectedType: '预期类型', fix: '修复提示',
  pathText: '预测路径', pathCount: '路径数量', complete: '覆盖完整',
}))
const identityFields = ['name', 'employeeName', 'userName', 'code', 'title', 'key', 'action', 'status', 'id']
const changeFields = ['create', 'update', 'delete', 'unchanged', 'blocked']
const listFields = ['items', 'records', 'rows', 'list', 'data', 'resources', 'users', 'nodes']
const metadata = new Set(['kind', 'changeSetKind', 'success'])
const bpmWriteKinds = new Set(['eadp.bpm.graph.import.v1', 'eadp.bpm.publish.v1', 'eadp.bpm.repair.v1'])
const stageLabels = new Map([
  ['success', '成功'], ['failed', '失败'], ['error', '失败'],
  ['unverified', '未确认'], ['blocked', '受阻'], ['skipped', '未执行'],
])

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const label = key => labels.get(key) ?? key
const short = (value, max = 120) => value.length > max ? value.slice(0, max - 1) + '…' : value

function valueText(value, key) {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'number') {
    return !Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value) ? '见原始输出' : String(value)
  }
  if (typeof value === 'string') return short(key === 'action' && changeFields.includes(value) ? label(value) : value)
  if (Array.isArray(value)) return value.length + ' 项'
  if (isRecord(value)) return Object.keys(value).length + ' 个字段'
  return '—'
}

function readJson(text) {
  try { return JSON.parse(text) } catch { return undefined }
}

function fieldPairs(record, keys = Object.keys(record)) {
  return keys.filter(key => !metadata.has(key) && Object.hasOwn(record, key))
    .slice(0, maxFields).map(key => [short(label(key), 48), valueText(record[key], key)])
}

function prioritize(keys, preferred) {
  return [...preferred.filter(key => keys.includes(key)), ...keys.filter(key => !preferred.includes(key))]
}

function rowTable(items, preferred = identityFields) {
  if (!items.length) return undefined
  const rows = items.slice(0, maxRows)
  if (!rows.every(isRecord)) {
    return { columns: ['内容'], rows: rows.map(row => [valueText(row)]), remaining: items.length - rows.length }
  }
  const scalarKeys = [...new Set(rows.flatMap(Object.keys))].filter(key => !metadata.has(key) &&
    rows.some(row => row[key] !== null && ['string', 'number', 'boolean'].includes(typeof row[key])))
  const keys = prioritize(scalarKeys, preferred).slice(0, maxColumns)
  if (!keys.length) return undefined
  return {
    columns: keys.map(key => short(label(key), 48)),
    rows: rows.map(row => keys.map(key => valueText(row[key], key))),
    remaining: items.length - rows.length,
  }
}

function listPreview(items, total) {
  return {
    title: items.length ? '返回 ' + items.length + ' 条记录' : '本次返回 0 条记录',
    fields: Number.isSafeInteger(total) && total > items.length ? [['匹配总数', String(total)]] : [],
    table: rowTable(items),
  }
}

function readNdjson(text) {
  const [first, ...lines] = text.trim().split('\n')
  const meta = readJson(first)
  if (meta?.type !== 'meta' || !Array.isArray(meta.schema) || !meta.schema.every(key => typeof key === 'string')) return
  const rows = lines.map(readJson)
  if (!rows.every(row => row?.type === 'row' && Array.isArray(row.v))) return
  const items = rows.map(row => Object.fromEntries(meta.schema.map((key, index) => [key, row.v[index]])))
  return listPreview(items, meta.kind === 'eadp.resource.query.v1' ? meta.total : undefined)
}

function bpmWritePreview(value) {
  if (value.kind === 'eadp.bpm.publish.v1') {
    const progress = value.progress ?? value.batch?.progress
    if (value.mode === 'progress' && isRecord(progress)) {
      return {
        title: '流程发布批次进度',
        fields: [...fieldPairs(value, ['batchId']), ...fieldPairs(progress, ['schedule', 'totalCount', 'successCount', 'failCount'])],
      }
    }
  }
  const stages = [
    ['保存草稿', value.write], ['发布', value.publish], ['回查', value.verify], ['复测', value.test?.after],
  ]
  const fields = stages.filter(([, stage]) => stageLabels.has(stage?.status))
    .map(([name, stage]) => [name, stageLabels.get(stage.status)])
  if (!fields.length) return undefined
  const written = value.write?.written
  if (Number.isSafeInteger(written)) fields.push(['已保存草稿数', String(written)])
  const batchId = value.batch?.batchId ?? value.publish?.batchId
  if (typeof batchId === 'string') fields.push(['发布批次', short(batchId)])
  if (typeof value.verify?.code === 'string') fields.push(['回查代码', short(value.verify.code)])
  const detail = value.write?.message ?? value.verify?.reason ?? value.test?.after?.message
  if (typeof detail === 'string') fields.push(['说明', short(detail, 300)])
  let title = '流程操作结果'
  if (value.kind === 'eadp.bpm.graph.import.v1' && value.write?.status === 'success' && value.verify?.status === 'failed') {
    title = '流程草稿已保存，回查未通过'
  } else if (value.kind === 'eadp.bpm.publish.v1' && value.applied === true && value.verify?.status === 'failed') {
    title = '流程已提交发布，激活版本未确认'
  } else if (value.kind === 'eadp.bpm.repair.v1' && value.publish?.status === 'unverified') {
    title = '流程草稿已保存并发布，激活版本未确认'
  }
  return { title, fields }
}

function errorPreview(text, value) {
  const payload = value ?? text.trim().split('\n').reverse().map(readJson).find(parsed =>
    parsed?.success === false || bpmWriteKinds.has(parsed?.kind))
  if (bpmWriteKinds.has(payload?.kind)) return bpmWritePreview(payload)
  if (typeof payload?.message !== 'string' || !payload.message.trim()) return undefined
  return {
    title: short(payload.message, 300),
    fields: typeof payload.code === 'string' ? [['错误代码', short(payload.code)]] : [],
    ...(Array.isArray(payload.detail?.locations) && {
      table: rowTable(payload.detail.locations, ['nodeName', 'jsonPath', 'expectedType', 'fix']),
    }),
  }
}

export function describeResult(output, { status, kind } = {}) {
  if (typeof output !== 'string' || !output.trim()) return undefined
  const value = readJson(output)
  if (status === 'error' || value?.success === false) return errorPreview(output, value)
  if (Array.isArray(value)) return listPreview(value)
  if (!isRecord(value)) return output.includes('\n') ? readNdjson(output) : undefined
  if (bpmWriteKinds.has(value.kind)) {
    const view = bpmWritePreview(value)
    if (view) return view
  }
  if ((value.kind === 'eadp.position.list.v1' || value.kind === 'eadp.position.members.v1') && Array.isArray(value.positions)) {
    return listPreview(value.positions, value.vacantCount ?? value.candidateCount)
  }
  if (value.kind === 'eadp.bpm.test.flows.v1' && Array.isArray(value.flows)) {
    return listPreview(value.flows, value.count)
  }
  if (value.kind === 'eadp.resource.count.v1' || value.kind === 'eadp.resource.summary.v1') {
    if (Number.isSafeInteger(value.count)) {
      return { title: '共 ' + value.count + ' 条记录', fields: isRecord(value.summaryInfo) ? fieldPairs(value.summaryInfo) : [] }
    }
  }
  if (value.kind === 'eadp.resource.detail.v1') {
    if (value.item === null) return { title: '未找到匹配的记录', fields: [] }
    if (isRecord(value.item)) {
      return { title: '记录详情', fields: fieldPairs(value.item, prioritize(Object.keys(value.item), identityFields)) }
    }
  }
  if (value.kind === 'eadp.resource.change-set.v1' && isRecord(value.summary)) {
    const statusFields = kind === 'write' ? ['applied', 'verified', 'skippedBlocked', 'operationId'] : []
    return {
      title: kind === 'write' ? '写入结果' : kind === 'preview' ? '变更预览' : '差异概览',
      fields: [...fieldPairs(value.summary, changeFields), ...fieldPairs(value, statusFields)],
      table: Array.isArray(value.changes) ? rowTable(value.changes, ['action', 'key', 'resource']) : undefined,
    }
  }
  const record = value.success === true && isRecord(value.data) ? value.data : value
  const entries = Object.entries(record).filter(([key]) => !metadata.has(key))
  const list = listFields.find(key => Array.isArray(record[key]))
  if (list && (value.kind === 'eadp.resource.query.v1' || entries.filter(([, item]) => Array.isArray(item)).length === 1)) {
    const view = listPreview(record[list], value.kind === 'eadp.resource.query.v1' ? value.total : undefined)
    return { ...view, fields: [...view.fields, ...fieldPairs(record, entries.filter(([key]) => key !== list &&
      !['environment', 'resource', 'count', 'total'].includes(key)).map(([key]) => key))].slice(0, maxFields) }
  }
  if (!entries.length) return undefined
  return { title: '结果摘要', fields: fieldPairs(record) }
}

export function resultCard(output, context) {
  const view = describeResult(output, context)
  if (!view) return undefined
  const details = view.fields.map(([key, value]) => key + ' ' + value)
  return { card: 'generic', content: [{ type: 'text', text: [view.title, ...details].join('\n') }] }
}
