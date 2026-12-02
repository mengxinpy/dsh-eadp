import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isEnvironmentName, parseEnvironmentUrl, validExpiry } from './auth.mjs'

function validConnection(connection) {
  if (!isEnvironmentName(connection.environment) || parseEnvironmentUrl(connection.baseUrl) !== connection.baseUrl ||
      (connection.tenantCode !== undefined && (typeof connection.tenantCode !== 'string' || !connection.tenantCode)) ||
      (connection.adminType !== undefined && !['GlobalAdmin', 'TenantAdmin'].includes(connection.adminType))) return false
  if (connection.token === undefined && connection.tokenEnv === undefined && connection.expiresOn === undefined) return true
  return Boolean(connection.tenantCode && validExpiry(connection.expiresOn, '0000-01-01') &&
    /^DSH_EADP_[A-F0-9]{32}$/.test(connection.tokenEnv) &&
    typeof connection.token === 'string' && connection.token && !/[\r\n\0]/.test(connection.token))
}

function connectionRecord(connections, currentEnvironment) {
  if (!Array.isArray(connections) || !connections.every(validConnection)) throw new Error()
  const names = new Set(connections.map(connection => connection.environment))
  if (names.size !== connections.length || currentEnvironment !== null && !names.has(currentEnvironment)) throw new Error()
  return {
    version: 1,
    currentEnvironment,
    connections: connections.map(({ environment, baseUrl, tenantCode, adminType, expiresOn, tokenEnv, token }) =>
      Object.fromEntries(Object.entries({ environment, baseUrl, tenantCode, adminType, expiresOn, tokenEnv, token })
        .filter(([, value]) => value !== undefined))),
  }
}

export function createConnectionStore(profileDir) {
  const directory = join(profileDir, 'eadp')
  const file = join(directory, 'connections.json')
  return {
    async load(signal) {
      let stored
      try {
        stored = await readFile(file, { encoding: 'utf8', signal })
      } catch (error) {
        signal?.throwIfAborted()
        if (error.code === 'ENOENT') return { connections: [], currentEnvironment: null }
        throw new Error('无法读取本机 EADP 登录记录，请检查 DSH 配置目录的访问权限。')
      }
      try {
        const data = JSON.parse(stored)
        if (data.version !== 1) throw new Error()
        return connectionRecord(data.connections, data.currentEnvironment)
      } catch {
        throw new Error('本机 EADP 登录记录格式无效。')
      }
    },
    async save(connections, currentEnvironment, signal) {
      const staging = file + '.' + randomUUID() + '.tmp'
      try {
        signal?.throwIfAborted()
        const stored = connectionRecord(connections, currentEnvironment)
        await mkdir(directory, { recursive: true, mode: 0o700 })
        await writeFile(staging, JSON.stringify(stored), { flag: 'wx', mode: 0o600, signal })
        signal?.throwIfAborted()
        await rename(staging, file)
      } catch {
        signal?.throwIfAborted()
        throw new Error('无法保存本机 EADP 登录记录，请检查环境信息和 DSH 配置目录的写入权限。')
      } finally {
        await rm(staging, { force: true }).catch(() => {})
      }
    },
  }
}
