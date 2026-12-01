import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { isEnvironmentName, parseEnvironmentUrl, validExpiry } from './auth.mjs'

const exec = promisify(execFile)

function validConnection(connection) {
  if (!isEnvironmentName(connection.environment) || parseEnvironmentUrl(connection.baseUrl) !== connection.baseUrl ||
      (connection.tenantCode !== undefined && (typeof connection.tenantCode !== 'string' || !connection.tenantCode)) ||
      (connection.adminType !== undefined && !['GlobalAdmin', 'TenantAdmin'].includes(connection.adminType))) return false
  if (connection.token === undefined && connection.tokenEnv === undefined && connection.expiresOn === undefined) return true
  return Boolean(connection.tenantCode && validExpiry(connection.expiresOn, '0000-01-01') &&
    /^DSH_EADP_[A-F0-9]{32}$/.test(connection.tokenEnv) &&
    typeof connection.token === 'string' && connection.token && !/[\r\n\0]/.test(connection.token))
}

export function createKeychain(scope) {
  const service = 'com.dsh.eadp.' + createHash('sha256').update(scope).digest('hex')
  const item = ['-a', 'connections', '-s', service]

  function call(args, signal) {
    return exec('/usr/bin/security', args, {
      env: { ...process.env, LC_ALL: 'C' }, maxBuffer: 256_000, timeout: 20_000, signal,
    })
  }

  async function read(signal) {
    try {
      const { stdout } = await call(['find-generic-password', ...item, '-w'], signal)
      return stdout.trimEnd()
    } catch (error) {
      signal?.throwIfAborted()
      if (error.code === 44 && /could not be found/i.test(error.stderr)) return null
      throw new Error('无法读取 macOS 钥匙串，请解锁登录钥匙串后重试。')
    }
  }

  return {
    async load(signal) {
      const stored = await read(signal)
      if (stored === null) return { connections: [], currentEnvironment: null }
      try {
        const data = JSON.parse(stored)
        if (data.version !== 1 || !Array.isArray(data.connections) || !data.connections.every(validConnection)) {
          throw new Error()
        }
        if (new Set(data.connections.map(connection => connection.environment)).size !== data.connections.length ||
            data.currentEnvironment !== null && !data.connections.some(connection => connection.environment === data.currentEnvironment)) {
          throw new Error()
        }
        return data
      } catch {
        throw new Error('macOS 钥匙串中的 EADP 登录记录格式无效。')
      }
    },
    async save(connections, currentEnvironment, signal) {
      try {
        if (connections.length === 0) {
          try { await call(['delete-generic-password', ...item], signal) } catch (error) {
            if (error.code !== 44 || !/could not be found/i.test(error.stderr)) throw error
          }
          return
        }
        const stored = JSON.stringify({ version: 1, currentEnvironment, connections })
        // security's interactive mode reads its command from stdin, keeping the token out of OS argv.
        const process = call(['-q', '-i'], signal)
        process.child.stdin.on('error', () => {})
        process.child.stdin.end('add-generic-password -U ' + item.join(' ') + ' -X ' +
          Buffer.from(stored).toString('hex') + '\n')
        await process
        if (await read(signal) !== stored) throw new Error()
      } catch {
        signal?.throwIfAborted()
        throw new Error('无法保存 EADP 登录，请确认 macOS 登录钥匙串可用后重试。')
      }
    },
  }
}
