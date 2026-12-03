import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { Sidebar } from './sidebar.mjs'

const h = React.createElement
let Panel
window.__ModuleLoader__ = {
  load({ factory }) {
    factory(() => React).apply({
      effect: apply => apply(),
      sidebarRightTabs: { register() {} },
      slots: {
        inject: (name, apply) => { if (name === 'sidebar.right.pane.tab') apply() },
        register: (_slot, view) => { Panel = view },
      },
    })
  },
}
await import('./core/client/index.js')
delete window.__ModuleLoader__

const names = { codex: 'Codex', workbuddy: 'WorkBuddy' }
const path = '/local/approvals'
const headers = { 'X-EADP-Panel': '1' }

async function approvals(signal, decision) {
  const options = { cache: 'no-store', headers, signal }
  if (decision) {
    options.method = 'POST'
    options.headers = { ...headers, 'Content-Type': 'application/json' }
    options.body = JSON.stringify(decision)
  }
  const response = await fetch(path, options)
  if (!response.ok) throw new Error((await response.json()).error)
  return response.json()
}

function App() {
  const [collapsed, setCollapsed] = React.useState(false)
  const [state, setState] = React.useState({ items: [] })
  const [status, setStatus] = React.useState('')
  const [decisionError, setDecisionError] = React.useState('')
  const [busy, setBusy] = React.useState('')

  React.useEffect(() => {
    const controller = new AbortController()
    let timer
    async function check() {
      try {
        setState(await approvals(controller.signal))
        setStatus('')
      } catch {
        if (!controller.signal.aborted) setStatus('连接已断开，请从客户端重新打开面板。')
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(check, 1250)
      }
    }
    void check()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [])

  async function decide(id, allow) {
    setBusy(id)
    setDecisionError('')
    try {
      await approvals(undefined, { id, allow })
      setState(previous => ({ ...previous, items: previous.items.filter(item => item.id !== id) }))
    } catch (error) {
      setDecisionError(error.message)
    } finally {
      setBusy('')
    }
  }

  const expanded = !collapsed || state.items.length > 0
  return h('aside', { className: 'eadp-side' + (expanded ? '' : ' eadp-side--collapsed'), 'aria-label': 'EADP 管理面板' },
    h('header', { className: 'eadp-top' },
      h('span', null, names[state.host] ?? 'EADP'),
      h('button', { type: 'button', disabled: state.items.length > 0, 'aria-expanded': expanded,
        'aria-controls': 'eadp-body', onClick: () => setCollapsed(value => !value) }, expanded ? '收起面板' : '展开面板')),
    h('div', { className: 'eadp-body', id: 'eadp-body', hidden: !expanded },
      status && h('p', { role: 'status', className: 'eadp-status' }, status),
      decisionError && h('p', { role: 'alert', className: 'eadp-status' }, decisionError),
      ...state.items.map(({ id, reason, args, expiresAt }) => h('section', { key: id, className: 'eadp-approval', 'aria-label': '写入确认' },
        h('strong', null, '写入确认'),
        h('p', null, reason),
        h('pre', null, 'eadp ' + args.map(arg => /\s/.test(arg) ? JSON.stringify(arg) : arg).join(' ')),
        h('div', { className: 'eadp-approval-actions' },
          h('span', null, '有效至 ' + new Date(expiresAt).toLocaleTimeString('zh-CN')),
          h('button', { type: 'button', disabled: Boolean(busy), onClick: () => void decide(id, false) }, '拒绝'),
          h('button', { type: 'button', className: 'eadp-confirm', disabled: Boolean(busy),
            onClick: () => void decide(id, true) }, '确认本次写入')))),
      h('div', { className: 'eadp-original' }, h(Panel))))
}

createRoot(document.getElementById('root')).render(h(location.pathname === '/view/' ? Sidebar : App))
