const sensitive = /(?:password|passwd|secret|apikey)$|^(?:xapi|access|refresh|api|auth|session|user|bearer)?token$|^(?:authorization|sessionid|xsid)$/i
const masked = '[已隐去]'

export function sensitiveKey(key) {
  return sensitive.test(key.replace(/[-_]/g, ''))
}

export function redact(value) {
  // CLI compact output is normally JSON. Treat compound and numeric secrets like strings.
  const stringify = entry => JSON.stringify(entry, (key, field) => sensitiveKey(key) ? masked : field)
  try {
    return stringify(JSON.parse(value))
  } catch {
    const lines = value.trim().split('\n')
    if (lines.length > 1) {
      try {
        const meta = JSON.parse(lines[0])
        if (meta?.type === 'meta' && Array.isArray(meta.schema) && meta.schema.every(key => typeof key === 'string')) {
          const hidden = meta.schema.map(sensitiveKey)
          return [stringify(meta), ...lines.slice(1).map(line => {
            const row = JSON.parse(line)
            if (row?.type === 'row' && Array.isArray(row.v)) row.v = row.v.map((field, index) => hidden[index] ? masked : field)
            return stringify(row)
          })].join('\n')
        }
      } catch { /* Fall back to the CLI diagnostics sanitizer. */ }
    }
    return value
      .replace(/([?&])([\w-]+)=([^\s&#"']+)/g, (match, separator, key) => sensitiveKey(key) ? separator + key + '=' + masked : match)
      .replace(/("([\w-]+)"\s*:\s*)("(?:\\.|[^"\\])*"|\d+|null|true|false)/gi, (match, prefix, key) => sensitiveKey(key) ? prefix + '"' + masked + '"' : match)
      .replace(/\b(Bearer\s+)\S+/gi, '$1' + masked)
  }
}

function describeArguments(args) {
  let hideNext = false
  return args.map(argument => {
    if (hideNext) {
      hideNext = false
      return masked
    }
    const match = argument.match(/^--([^=]+)(?:=(.*))?$/s)
    if (match && sensitiveKey(match[1])) {
      hideNext = match[2] === undefined
      return '--' + match[1] + (hideNext ? '' : '=' + masked)
    }
    const text = match?.[1] === 'data' && match[2] !== undefined ? '--data=' + redact(match[2]) : redact(argument)
    return text.length > 1600 ? text.slice(0, 1600) + '…' : text
  })
}

export function createApprovals() {
  const pending = new Map()
  const calls = new Map()
  return {
    async withArguments(id, args, run) {
      calls.set(id, args)
      try { return await run() } finally { calls.delete(id) }
    },
    request({ callId: id, reason, signal }) {
      if (signal.aborted) return 'denied'
      const args = describeArguments(calls.get(id) ?? [])
      const expiresAt = Date.now() + 45_000
      return new Promise(resolve => {
        const cancel = () => finish(false)
        const timer = setTimeout(cancel, expiresAt - Date.now())
        function finish(allow) {
          clearTimeout(timer)
          signal.removeEventListener('abort', cancel)
          pending.delete(id)
          resolve(allow ? 'allowed-once' : 'denied')
        }
        pending.set(id, { id, reason, args, expiresAt, finish })
        signal.addEventListener('abort', cancel, { once: true })
      })
    },
    list: () => Array.from(pending.values(), ({ finish, ...item }) => item),
    decide(id, allow) {
      const item = pending.get(id)
      if (!item) return false
      if (item.expiresAt <= Date.now()) {
        item.finish(false)
        return false
      }
      item.finish(allow)
      return true
    },
    close() {
      for (const item of pending.values()) item.finish(false)
    },
  }
}
