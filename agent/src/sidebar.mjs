import { createElement as h, Fragment, useEffect, useId, useRef, useState } from 'react'

const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium' })
const pluginName = 'dsh-eadp-manager'
const adminLabels = { GlobalAdmin: '全局管理员', TenantAdmin: '租户管理员' }
const statuses = { running: '执行中', success: '成功', error: '失败' }
const operationKinds = { '': '全部类型', environment: '环境', read: '查询', preview: '预览', write: '写入', help: '帮助' }
const operationTimes = { all: '全部时间', today: '今天', '7d': '近 7 天', '30d': '近 30 天' }

async function request(path, signal, data) {
  const options = { signal, headers: { 'X-DSH-EADP': '1' }, cache: 'no-store' }
  if (data !== undefined) {
    options.method = 'POST'
    options.headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify(data)
  }
  const response = await fetch('/view/' + path, options)
  const result = await response.json().catch(() => null)
  if (!response.ok || !result) throw new Error(result?.error ?? 'EADP 侧栏请求失败。')
  return result
}

const button = (label, onClick, props = {}) => h('button', {
  className: 'eadp-button', type: 'button', onClick, ...props,
}, label)
const arrow = () => h('span', { className: 'eadp-arrow', 'aria-hidden': true })

function Environments({ state, busy, act }) {
  const [login, setLogin] = useState(null)
  const [challenge, setChallenge] = useState(null)
  const [focus, setFocus] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const strip = useRef(null)
  const formId = useId()
  const environments = state?.environments ?? []
  const current = state?.currentEnvironment
  const focused = environments.find(item => item.name === focus) ?? environments.find(item => item.name === current) ?? environments[0]

  function updateEdges() {
    const el = strip.current
    if (!el) return
    const next = { left: el.scrollLeft > 1, right: el.scrollLeft + el.clientWidth + 1 < el.scrollWidth }
    setEdges(previous => previous.left === next.left && previous.right === next.right ? previous : next)
  }

  useEffect(() => {
    if (!strip.current) return
    const observer = new ResizeObserver(updateEdges)
    observer.observe(strip.current)
    updateEdges()
    return () => observer.disconnect()
  }, [environments.length])

  function scroll(direction) {
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    strip.current?.scrollBy({ left: direction * 112, behavior })
  }

  async function submit(event) {
    event.preventDefault()
    const form = event.currentTarget
    const data = Object.fromEntries(new FormData(form))
    if (form.elements.password) form.elements.password.value = ''
    if (form.elements.value) form.elements.value.value = ''
    const saveOnly = event.nativeEvent.submitter?.value === 'save'
    const result = saveOnly ? await act('save', { address: data.address }, '地址已保存，请登录授权。')
      : challenge ? await act('login/answer', { id: challenge.id, value: data.value }, '已授权，CLI 可以使用此环境。')
      : await act('login', { ...data, environment: login.environment }, '已授权，CLI 可以使用此环境。')
    if (!result && challenge) await request('login/cancel', undefined, { id: challenge.id }).catch(() => {})
    setChallenge(result?.challenge ? result : null)
    if (result && !result.challenge) {
      setLogin(null)
      setFocus(null)
    }
  }

  useEffect(() => {
    if (!challenge) return
    function abandon() {
      void fetch('/view/login/cancel', {
        method: 'POST', keepalive: true, headers: { 'X-DSH-EADP': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: challenge.id }),
      }).catch(() => {})
    }
    window.addEventListener('pagehide', abandon)
    return () => window.removeEventListener('pagehide', abandon)
  }, [challenge])

  async function cancelLogin() {
    if (challenge) await act('login/cancel', { id: challenge.id }, '已取消登录。')
    setChallenge(null)
    setLogin(null)
  }

  function renderLogin() {
    const dateIn = days => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })
      .format(new Date(Date.now() + days * 86400000))
    const input = (label, name, props = {}) => h('label', null, label,
      h('input', { name, required: true, disabled: busy, ...props }))
    const step = challenge?.challenge
    return h('form', { id: formId, className: 'eadp-env-form', method: 'post', autoComplete: 'off', onSubmit: submit },
      step ? h(Fragment, { key: challenge.id + step.mode },
        h('p', null, step.message),
        step.image && h('img', { src: step.image, alt: '图形验证码' }),
        input(step.mode === 'tenant' ? '租户代码' : '验证码', 'value', { autoFocus: true, maxLength: 100 }))
        : h(Fragment, null,
          input('EADP 地址', 'address', { defaultValue: login.address, readOnly: !!login.environment, maxLength: 350, placeholder: '域名或门户网址' }),
          input('管理员账号', 'account', { maxLength: 100 }),
          input('密码', 'password', { type: 'password', maxLength: 200 }),
          input('失效日期', 'expiresOn', { type: 'date', min: dateIn(1), defaultValue: dateIn(7) })),
      h('small', null, '授权后自动申请 API Key 并保存在本机。'),
      h('div', { className: 'eadp-actions' },
        h('button', { type: 'submit', className: 'eadp-button eadp-primary', disabled: busy }, step ? '验证' : '登录并授权'),
        !step && !login.environment && h('button', { type: 'submit', className: 'eadp-button', disabled: busy, formNoValidate: true, value: 'save' }, '仅保存地址'),
        button('取消', cancelLogin, { disabled: busy })))
  }

  async function confirmAction() {
    const { action, environment } = confirm
    const message = action === 'delete' ? '已删除环境。' : '已退出登录，环境地址已保留。'
    if (await act(action, { environment }, message)) setConfirm(null)
  }

  const confirming = confirm?.environment === focused?.name && confirm
  return h('section', { className: 'eadp-card' },
    h('div', { className: 'eadp-card-head' }, h('h2', null, '环境列表'),
      h('div', { className: 'eadp-actions' },
        (edges.left || edges.right) && h(Fragment, null,
          button('‹', () => scroll(-1), { disabled: !edges.left, 'aria-label': '向左滚动环境' }),
          button('›', () => scroll(1), { disabled: !edges.right, 'aria-label': '向右滚动环境' })),
        !login && button('新增环境', () => { setConfirm(null); setLogin({}) }, { disabled: !state || busy, 'aria-controls': formId }))),
    login && renderLogin(),
    environments.length > 0 ? h('ul', { className: 'eadp-tiles', ref: strip, onScroll: updateEdges }, environments.map(item =>
      h('li', { key: item.name }, h('button', { className: 'eadp-tile', type: 'button', title: item.baseUrl, disabled: busy || Boolean(login),
        'aria-current': item.name === current ? 'true' : undefined, 'aria-pressed': item.name === focused?.name,
        onClick: () => { setConfirm(null); setFocus(item.name) } },
      h('strong', null, item.name),
      h('span', { className: 'eadp-tile-meta' },
        h('span', { className: 'eadp-status', 'data-state': item.signedIn ? 'success' : item.expired ? 'error' : undefined },
          item.signedIn ? '已登录' : item.expired ? '已失效' : '未登录'),
        adminLabels[item.adminType] && h('span', { className: 'eadp-admin', 'data-admin': item.adminType }, adminLabels[item.adminType]))))))
      : !login && h('p', { className: 'eadp-empty' }, state ? '暂无环境。' : '正在读取环境…'),
    focused && !login && h('div', { className: 'eadp-env-detail' },
      h('p', { className: 'eadp-address' }, focused.baseUrl),
      (focused.tenantCode || focused.expiresOn) && h('small', null,
        [focused.tenantCode && '租户 ' + focused.tenantCode, focused.expiresOn && '失效日期 ' + focused.expiresOn].filter(Boolean).join(' · ')),
      confirming ? h(Fragment, null,
        h('p', { className: 'eadp-confirm-text' }, confirming.action === 'delete'
          ? '删除「' + focused.name + '」的本机环境地址和凭据？'
          : '清除「' + focused.name + '」的本机凭据并保留地址？'),
        h('div', { className: 'eadp-actions' },
          button(confirming.action === 'delete' ? '确认删除' : '确认退出', confirmAction, { className: 'eadp-button eadp-danger', disabled: busy }),
          button('取消', () => setConfirm(null), { disabled: busy })))
        : h('div', { className: 'eadp-actions' },
          button(focused.signedIn || focused.expired ? '重新授权' : '登录授权',
            () => setLogin({ environment: focused.name, address: focused.baseUrl }), { className: 'eadp-button eadp-primary', disabled: busy }),
          focused.name !== current && button('选用', () => act('select', { environment: focused.name }, '已切换当前环境。'), { className: 'eadp-button eadp-primary', disabled: busy }),
          h('a', { className: 'eadp-button eadp-portal', href: focused.baseUrl + '/#/user/login',
            target: '_blank', rel: 'noopener noreferrer', title: '打开 ' + focused.name + ' 的门户登录页' }, '打开门户'),
          (focused.signedIn || focused.expired) && button('退出登录', () => setConfirm({ action: 'logout', environment: focused.name }), { disabled: busy }),
          button('删除', () => setConfirm({ action: 'delete', environment: focused.name }), { className: 'eadp-button eadp-danger', disabled: busy }))))
}

const prettyCharLimit = 60_000

// 只在字符串之外补换行与缩进：数值（含超出安全整数的 ID）按原字面量保留，不做解析再序列化。
function indentJson(text) {
  const lines = []
  const pad = depth => '  '.repeat(depth)
  let depth = 0
  let current = ''
  let quoted = false
  let escaped = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (quoted) {
      current += char
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') quoted = false
      continue
    }
    if (char === '"') { quoted = true; current += char; continue }
    if (char === ' ' || char === '\n' || char === '\r' || char === '\t') continue
    if (char === '{' || char === '[') {
      const close = char === '{' ? '}' : ']'
      const skipped = /^\s*/.exec(text.slice(index + 1))[0].length
      if (text[index + 1 + skipped] === close) {
        current += char + close
        index += skipped + 1
        continue
      }
      current += char
      lines.push(current)
      current = pad(++depth)
      continue
    }
    if (char === '}' || char === ']') {
      lines.push(current)
      current = pad(--depth) + char
      continue
    }
    if (char === ',') { lines.push(current + ','); current = pad(depth); continue }
    if (char === ':') { current += ': '; continue }
    current += char
  }
  if (current) lines.push(current)
  return lines.join('\n')
}

// 只美化对象和数组：单个数字、字符串、true/null 不是可读的 JSON 文档，原样显示更贴近 CLI 输出。
function prettyValue(text) {
  const trimmed = text.trim()
  if (!/^[[{]/.test(trimmed) || !/[\]}]$/.test(trimmed)) return null
  try { JSON.parse(trimmed) } catch { return null }
  return indentJson(trimmed)
}

function prettyOutput(text) {
  if (!text.trim()) return '暂无输出。'
  if (text.length > prettyCharLimit) return text
  let formatted = prettyValue(text)
  if (formatted === null && text.includes('\n')) {
    formatted = text.split('\n').map(line => {
      const trimmed = line.trim()
      if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return line
      return prettyValue(trimmed) ?? line
    }).join('\n')
  }
  if (formatted === null || formatted.length > prettyCharLimit) return text
  return formatted
}

function jsonTokens(text) {
  if (text.length > prettyCharLimit || !/(?:^|\n)\s*[\[{]/.test(text)) return text
  const tokens = []
  let end = 0
  for (const token of text.matchAll(/("(?:\\.|[^"\\])*")|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g)) {
    tokens.push(text.slice(end, token.index))
    end = token.index + token[0].length
    const type = token[1] ? (/^\s*:/.test(text.slice(end)) ? 'key' : 'string') : token[2] ? 'number' : 'literal'
    tokens.push(h('span', { key: token.index, 'data-json': type }, token[0]))
  }
  tokens.push(text.slice(end))
  return tokens
}

const omission = '\n[其余输出已省略]'

function Result({ value }) {
  const view = value.result
  const table = view?.table
  const text = typeof value.text === 'string' ? value.text.trim() : ''
  const truncated = text.endsWith(omission)
  const raw = truncated ? text.slice(0, -omission.length).trim() : text
  return h(Fragment, null,
    view && h('strong', { className: 'eadp-result-title' }, view.title),
    view?.fields.length > 0 && h('dl', { className: 'eadp-result-fields' }, view.fields.map(([name, value], index) =>
      h('div', { className: 'eadp-field', key: index }, h('dt', null, name), h('dd', null, value)))),
    table && h('div', { className: 'eadp-result-table', tabIndex: 0, role: 'region', 'aria-label': '记录预览' },
      h('table', null,
        h('thead', null, h('tr', null, table.columns.map((column, index) => h('th', { key: index, scope: 'col' }, column)))),
        h('tbody', null, table.rows.map((row, index) => h('tr', { key: index }, row.map((value, cell) => h('td', { key: cell }, value))))))),
    table?.remaining > 0 && h('small', null, '另有 ' + table.remaining + ' 条结果'),
    !view && (raw ? h('pre', { className: 'eadp-result-text' }, jsonTokens(prettyOutput(raw)))
      : h('small', null, '暂无执行结果。')),
    view && raw && h('details', { className: 'eadp-result-raw' },
      h('summary', null, '原始输出'),
      h('pre', { className: 'eadp-output' }, jsonTokens(prettyOutput(raw)))),
    truncated && h('small', { className: 'eadp-result-truncated' },
      '本机只保留前 ' + raw.length + ' 个字符，完整输出请在本机终端执行 eadp 查看。'))
}

function Operation({ item }) {
  const [open, setOpen] = useState(false)
  const [detail, setDetail] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open || item.status === 'running') return
    const controller = new AbortController()
    request('operations/' + item.id, controller.signal).then(
      value => { if (!controller.signal.aborted) { setError(''); setDetail(value) } },
      error => { if (!controller.signal.aborted) setError(error.message) },
    )
    return () => controller.abort()
  }, [open, item.id, item.status])

  return h('li', null, h('details', { className: 'eadp-operation', onToggle: event => setOpen(event.currentTarget.open) },
    h('summary', null, arrow(), h('span', { className: 'eadp-operation-main' },
      h('strong', null, item.label ?? item.command),
      h('small', null, [item.environment, dateTime.format(new Date(item.time)), typeof item.durationMs === 'number' && (item.durationMs / 1000).toFixed(1) + ' 秒'].filter(Boolean).join(' · '))),
    h('span', { className: 'eadp-status', 'data-state': item.status }, statuses[item.status])),
    open && h('div', { className: 'eadp-result', 'data-kind': item.kind, 'data-state': item.status },
      error ? h('p', { role: 'alert' }, error) : detail ? h(Result, { value: detail })
        : h('small', null, item.status === 'running' ? '执行完成后显示结果。' : '正在读取结果…'))))
}

function since(range) {
  if (range === 'today') { const date = new Date(); date.setHours(0, 0, 0, 0); return date.getTime() }
  return Date.now() - (range === '7d' ? 7 : 30) * 86_400_000
}

function History({ state }) {
  const [open, setOpen] = useState(true)
  const [kind, setKind] = useState('')
  const [range, setRange] = useState('all')
  const [result, setResult] = useState(null)
  const historyId = useId()
  const filtered = kind !== '' || range !== 'all'
  useEffect(() => {
    if (!state || !filtered || !open) return
    const controller = new AbortController()
    const query = new URLSearchParams({ limit: '50' })
    if (kind) query.set('kind', kind)
    if (range !== 'all') query.set('from', String(since(range)))
    request('operations?' + query, controller.signal).then(
      value => { if (!controller.signal.aborted) setResult(value) },
      error => { if (!controller.signal.aborted) setResult({ error: error.message }) },
    )
    return () => controller.abort()
  }, [state, open, filtered, kind, range])

  const records = filtered ? result?.operations : state?.operations
  const select = (label, value, change, options) => h('select', { 'aria-label': label, value, onChange: event => {
    setResult(null)
    change(event.target.value)
  } }, Object.entries(options).map(([key, text]) => h('option', { key, value: key }, text)))

  return h('section', { className: 'eadp-card' },
    h('h2', { className: 'eadp-card-title' }, h('button', { type: 'button', className: 'eadp-history-toggle', 'aria-expanded': open,
      'aria-controls': historyId, onClick: () => setOpen(value => !value) }, '最近操作',
    records?.length > 0 && h('small', { 'aria-hidden': true }, records.length + ' 条'), arrow())),
    h('div', { id: historyId, hidden: !open },
      state && h('div', { className: 'eadp-filters' },
        select('按类型筛选操作', kind, setKind, operationKinds), select('按时间筛选操作', range, setRange, operationTimes)),
      state?.persistDegraded && h('p', { className: 'eadp-empty' }, '操作记录未能写入本机。'),
      result?.error && filtered ? h('p', { className: 'eadp-empty', role: 'alert' }, result.error)
        : records?.length ? h('ol', { className: 'eadp-operations' }, records.map(item => h(Operation, { key: item.id, item })))
          : h('p', { className: 'eadp-empty' }, !state || filtered && !result ? '正在读取记录…' : filtered ? '没有匹配的操作记录。' : '暂无操作记录。')))
}

function Catalog() {
  const [open, setOpen] = useState(false)
  const [resources, setResources] = useState(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const contentId = useId()
  useEffect(() => {
    if (!open || resources) return
    const controller = new AbortController()
    request('resources', controller.signal).then(
      value => { if (!controller.signal.aborted) setResources(value.resources) },
      error => { if (!controller.signal.aborted) setError(error.message) },
    )
    return () => controller.abort()
  }, [open, resources])

  const groups = new Map()
  const query = search.trim().toLowerCase()
  for (const item of resources ?? []) {
    const group = item.group ?? '其他资源'
    const words = [group, item.name, item.label, item.scope, ...(item.actions ?? []), ...(item.actionLabels ?? [])]
    if (query && !words.some(word => word?.toLowerCase().includes(query))) continue
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push(item)
  }
  return h('section', { className: 'eadp-card' },
    h('div', { className: 'eadp-card-head' }, h('h2', null, '可操作项'), h('div', { className: 'eadp-actions' },
      h('a', { href: 'https://ead.changhong.com/sei-kit-web/#/sei-kit-web/doc', target: '_blank', rel: 'noreferrer' }, '文档中心'),
      button(open ? '收起' : '查看能力', () => { setError(''); setOpen(value => !value) }, { 'aria-expanded': open, 'aria-controls': contentId }))),
    h('div', { id: contentId, hidden: !open },
      error ? h('p', { className: 'eadp-empty', role: 'alert' }, error) : !resources ? h('p', { className: 'eadp-empty' }, '正在读取可操作项…')
        : h(Fragment, null,
          h('input', { className: 'eadp-catalog-search', type: 'search', placeholder: '搜索可操作项', 'aria-label': '搜索可操作项', value: search, onChange: event => setSearch(event.target.value) }),
          groups.size ? Array.from(groups, ([group, items]) => h('details', { className: 'eadp-capability-group', key: group, open: query ? true : undefined },
            h('summary', null, arrow(), group, h('small', { className: 'eadp-group-count', 'aria-hidden': true }, items.length)),
            h('ul', null, items.map(item => h('li', { key: item.name },
              h('div', { className: 'eadp-capability-row' }, h('strong', null, item.label ?? item.name),
                item.scope && h('small', null, item.scope)),
              h('div', { className: 'eadp-capability-tags' }, (item.actionLabels ?? item.actions ?? []).map((action, index) =>
                h('span', { key: index, 'data-action': item.actions?.[index] }, action))))))))
            : h('p', { className: 'eadp-empty' }, query ? '没有找到匹配的可操作项。' : '暂无可操作项。'))))
}

export function Sidebar() {
  const [state, setState] = useState(null)
  const [connectionError, setConnectionError] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const [busy, setBusy] = useState(false)
  const updating = useRef(false)
  const revision = useRef(0)

  async function refresh(signal) {
    const stamp = ++revision.current
    try {
      const result = await request('state', signal)
      if (!signal?.aborted && stamp === revision.current) { setState(result); setConnectionError(false) }
    } catch {
      if (!signal?.aborted && stamp === revision.current) setConnectionError(true)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    let timer
    async function poll() {
      if (!updating.current) await refresh(controller.signal)
      if (!controller.signal.aborted) timer = setTimeout(poll, 2200)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [])

  async function act(path, data, message) {
    if (updating.current) return false
    updating.current = true
    revision.current++
    setBusy(true)
    setFeedback(null)
    try {
      const result = await request(path, undefined, data)
      if (path !== 'open-approval') await refresh()
      if (!result.challenge) setFeedback({ message: result.message ?? message })
      return result
    } catch (error) {
      setFeedback({ error: true, message: error.message })
      return false
    } finally {
      updating.current = false
      setBusy(false)
    }
  }

  return h('aside', { className: 'eadp-side eadp-viewer', 'aria-label': pluginName + ' 侧栏' },
    h('header', { className: 'eadp-top eadp-viewer-header' },
      h('img', { src: '/view/icon.svg', alt: '' }),
      h('div', null, h('h1', null, pluginName), h('small', null, '组织人员、权限与平台配置'))),
    h('div', { className: 'eadp-body eadp-viewer-content' },
      connectionError && h('p', { role: 'status', className: 'eadp-feedback' }, '连接已断开，请重新打开 EADP 侧栏。'),
      feedback && h('p', { className: 'eadp-feedback', role: feedback.error ? 'alert' : 'status' }, feedback.message),
      state?.pendingApprovals > 0 && h('div', { className: 'eadp-pending' },
        h('span', { role: 'status' }, state.pendingApprovals + ' 条写入待确认'), button('确认写入', () => void act('open-approval', {}), { disabled: busy })),
      h(Environments, { state, busy, act }),
      h(History, { state }),
      h(Catalog)))
}
