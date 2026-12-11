import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { rename, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { isEnvironmentName, login, parseEnvironmentUrl, shanghaiDate } from './lib/auth.mjs'
import { describeCapabilities, describeCommand, inspectCommand } from './lib/commands.mjs'
import { createConnectionStore } from './lib/connections.mjs'
import { createOperations } from './lib/operations.mjs'
import { describeResult, resultCard } from './lib/result-view.mjs'
import { createContractSync } from './lib/resource-contracts.mjs'
import { registerRoutes } from './lib/routes.mjs'
import { runEadp } from './lib/run.mjs'

export const name = 'eadp'
export const inject = ['tools']

const toolName = 'eadp_cli'

function operationArguments(args) {
  let hide = false
  return args.map(arg => {
    if (hide) {
      hide = false
      return '[已隐去]'
    }
    if (arg === '--data' || /^--[\w-]*(?:password|token|secret|api-key)$/i.test(arg)) {
      hide = true
      return arg
    }
    if (/^--(?:data|[\w-]*(?:password|token|secret|api-key))=/i.test(arg)) return arg.split('=')[0] + '=[已隐去]'
    return arg.slice(0, 256)
  })
}

const operationOutputLimit = 65_536

function redactOutput(value) {
  return value
    .replace(/("(?:password|passwd|token|apiKey|secret|authorization|sessionId|x-api-token|x-sid)"\s*:\s*)"(?:\\.|[^"\\])*"/gi, '$1"[已隐去]"')
    .replace(/([?&](?:apiKey|token|password)=)[^\s&#"']+/gi, '$1[已隐去]')
}

export function apply(ctx, config = {}) {
  const executable = config.executable ?? process.env.EADP_EXECUTABLE ??
    (process.platform === 'darwin' && existsSync('/opt/homebrew/bin/eadp') ? '/opt/homebrew/bin/eadp' : 'eadp')
  if (typeof executable !== 'string' || !executable.trim() || (executable !== 'eadp' && !isAbsolute(executable))) {
    throw new Error('EADP CLI 的 executable 须为绝对路径或 eadp。')
  }
  const lifecycle = new AbortController()
  const configDir = mkdtempSync(join(tmpdir(), 'dsh-eadp-'))
  const localConfigDir = resolve(process.env.EADP_CONFIG_DIR ?? join(homedir(), '.eadp-cli'))
  const syncContracts = createContractSync(configDir, localConfigDir)
  const connectionStore = createConnectionStore(ctx.get('profileContext')?.dir ??
    resolve(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'profiles', 'desktop'))
  const environments = new Map()
  const operations = createOperations({ capacity: config.operationsCapacity })
  const pending = new Set()
  let currentEnvironment = null
  let connecting = false
  let running = 0
  let history
  let restoration

  function isActive(connection) {
    return Boolean(connection?.token && connection.expiresOn > shanghaiDate())
  }

  async function writeRuntimeConfig(connections, selected) {
    const config = {
      currentEnvironment: isActive(connections.find(connection => connection.environment === selected)) ? selected : undefined,
      environments: Object.fromEntries(connections.filter(isActive).map(({ environment, baseUrl, tenantCode, tokenEnv }) =>
        [environment, { baseUrl, tenantCode, tokenEnv }])),
    }
    const staging = join(configDir, 'config.staging.json')
    await writeFile(staging, JSON.stringify(config), { mode: 0o600 })
    await rename(staging, join(configDir, 'config.yaml'))
  }

  function initialize() {
    restoration ??= track((async () => {
      await restoreHistory()
      const { connections, currentEnvironment: selected } = await connectionStore.load(lifecycle.signal)
      await writeRuntimeConfig(connections, selected)
      for (const connection of connections) environments.set(connection.environment, connection)
      currentEnvironment = selected
    })()).catch(error => {
      restoration = undefined
      throw error
    })
    return restoration
  }

  function restoreHistory() {
    history ??= operations.load().catch(error => {
      history = undefined
      throw error
    })
    return history
  }

  async function commit(next, selected) {
    await writeRuntimeConfig([...next.values()], selected)
    await connectionStore.save([...next.values()], selected, lifecycle.signal)
    environments.clear()
    for (const [alias, connection] of next) environments.set(alias, connection)
    currentEnvironment = selected
  }

  function resolveAlias(requested, url, tenantCode) {
    const saved = environments.get(requested)
    if (saved?.baseUrl === url && (!saved.tenantCode || saved.tenantCode === tenantCode)) return requested
    for (const connection of environments.values()) {
      if (connection.baseUrl === url && connection.tenantCode === tenantCode) return connection.environment
    }
    if (requested && !environments.has(requested)) return requested
    const stem = new URL(url).hostname.replace(/[^a-zA-Z0-9_.-]/g, '').split('.')[0].slice(0, 55)
    const base = isEnvironmentName(stem) ? stem : 'eadp'
    let alias = base
    for (let index = 2; environments.has(alias); index++) alias = base + '-' + index
    return alias
  }

  ctx.effect(() => async () => {
    lifecycle.abort()
    await Promise.allSettled(pending)
    environments.clear()
    rmSync(configDir, { recursive: true, force: true })
  }, 'EADP session cleanup')

  function combinedSignal(signal) {
    return signal ? AbortSignal.any([signal, lifecycle.signal]) : lifecycle.signal
  }

  function track(promise) {
    pending.add(promise)
    return promise.finally(() => pending.delete(promise))
  }

  function run(args, options = {}) {
    const locatingContract = args[0] === 'resource' && args[1] === 'contract-path'
    if (!locatingContract) syncContracts()
    return track(runEadp(['--compact', ...args], {
      executable, cwd: options.cwd, signal: combinedSignal(options.signal), timeoutMs: options.timeoutMs,
      env: { ...options.sessionEnv, EADP_CONFIG_DIR: locatingContract ? localConfigDir : configDir },
    }))
  }

  function summarize({ args, output, resultView, ...summary }) {
    return summary
  }

  function record(command, environment, args, presentation = { label: command, kind: 'environment' }) {
    const began = Date.now()
    const event = {
      id: operations.maxId() + 1, time: new Date(began).toISOString(), environment,
      command: 'eadp ' + command, ...presentation, status: 'running', success: null,
      args: args ? operationArguments(args) : undefined,
    }
    operations.add(event)
    return (success, resolvedEnvironment = event.environment, output) => {
      event.environment = resolvedEnvironment
      event.success = success
      event.status = success ? 'success' : 'error'
      event.durationMs = Math.max(0, Date.now() - began)
      if (output) {
        const redacted = redactOutput(output)
        event.output = redacted
        if (redacted.length > operationOutputLimit) {
          event.resultView = describeResult(redacted, event)
          event.output = redacted.slice(0, operationOutputLimit) + '\n[其余输出已省略]'
        }
      }
      void operations.persist(event)
    }
  }

  async function connect(input, ask, signal) {
    await initialize()
    const { environment } = input
    if (environment !== undefined && !isEnvironmentName(environment)) throw new Error('环境名称无效。')
    if (connecting || running) throw new Error('EADP 正在执行操作，请稍后再登录。')
    connecting = true
    const finish = record('登录', environment ?? null)
    try {
      const result = await run(['--version'], { signal })
      if (result.isError) throw new Error(result.content)
      const session = await track(login({
        input, executable, configDir, signal: combinedSignal(signal),
        chooseEnvironment: (url, tenant) => resolveAlias(environment, url, tenant),
      }, { ask }))
      const next = new Map(environments).set(session.environment, session)
      await commit(next, session.environment)
      finish(true, session.environment, '已验证管理员登录并保存此环境。')
      return session.environment
    } catch (error) {
      if (!lifecycle.signal.aborted) await writeRuntimeConfig([...environments.values()], currentEnvironment)
      finish(false, undefined, error.message)
      throw error
    } finally {
      connecting = false
    }
  }

  async function saveEnvironment(input, signal) {
    await initialize()
    combinedSignal(signal).throwIfAborted()
    if (connecting || running) throw new Error('EADP 正在执行操作，请稍后保存环境。')
    const baseUrl = parseEnvironmentUrl(input.address)
    const existing = Array.from(environments.values()).find(connection => connection.baseUrl === baseUrl)
    if (existing) throw new Error('此地址已有环境，请在列表中选择。')
    const environment = resolveAlias(undefined, baseUrl)
    connecting = true
    const finish = record('保存环境', environment)
    try {
      await commit(new Map(environments).set(environment, { environment, baseUrl }), currentEnvironment ?? environment)
      finish(true, environment, '已保存环境地址，可从环境列表登录。')
    } catch (error) {
      if (!lifecycle.signal.aborted) await writeRuntimeConfig([...environments.values()], currentEnvironment)
      finish(false, undefined, error.message)
      throw error
    } finally {
      connecting = false
    }
  }

  async function select(environment, signal) {
    await initialize()
    combinedSignal(signal).throwIfAborted()
    if (connecting || running) throw new Error('EADP 正在执行操作，请稍后切换环境。')
    if (!environments.has(environment)) throw new Error('请先登录该 EADP 环境。')
    connecting = true
    const finish = record('切换环境', environment)
    try {
      await commit(new Map(environments), environment)
      finish(true, environment, '已设为当前环境。')
    } catch (error) {
      if (!lifecycle.signal.aborted) await writeRuntimeConfig([...environments.values()], currentEnvironment)
      finish(false, undefined, error.message)
      throw error
    } finally {
      connecting = false
    }
  }

  async function removeEnvironment(environment, remove, signal) {
    await initialize()
    combinedSignal(signal).throwIfAborted()
    if (connecting || running) throw new Error('EADP 正在执行操作，请稍后管理环境。')
    if (!environments.has(environment)) throw new Error('请先登录该 EADP 环境。')
    connecting = true
    const finish = record(remove ? '删除环境' : '退出登录', environment)
    try {
      const next = new Map(environments)
      if (remove) {
        next.delete(environment)
      } else {
        const { baseUrl, tenantCode } = next.get(environment)
        next.set(environment, { environment, baseUrl, tenantCode })
      }
      const selected = remove && currentEnvironment === environment
        ? [...next.values()].find(isActive)?.environment ?? next.keys().next().value ?? null
        : currentEnvironment
      await commit(next, selected)
      finish(true, environment, remove ? '已删除本机环境及其凭据。' : '已清除本机凭据，环境地址仍可用于重新登录。')
    } catch (error) {
      if (!lifecycle.signal.aborted) await writeRuntimeConfig([...environments.values()], currentEnvironment)
      finish(false, undefined, error.message)
      throw error
    } finally {
      connecting = false
    }
  }

  async function state() {
    await initialize()
    return {
      currentEnvironment,
      // 0.2.1 之前的连接没有 adminType（登录时才知道）：保持 undefined，界面不显示类型标记，重新登录即补全。
      environments: Array.from(environments.values(), (connection) => ({
        name: connection.environment, baseUrl: connection.baseUrl, tenantCode: connection.tenantCode,
        adminType: connection.adminType,
        expiresOn: connection.expiresOn, signedIn: isActive(connection),
        expired: Boolean(connection.token && !isActive(connection)),
      })),
      operations: operations.list({ limit: 30 }).map(summarize),
      persistDegraded: operations.degraded,
    }
  }

  async function operation(id) {
    const event = await operations.get(id)
    if (!event) return undefined
    return { ...event, resultView: event.resultView ?? describeResult(event.output, event) }
  }

  async function historyQuery(filters) {
    await restoreHistory()
    const records = operations.list(filters)
    return { operations: records.map(summarize), count: records.length, persistDegraded: operations.degraded }
  }

  async function resources(signal) {
    await initialize()
    const result = await run(['resource', 'inspect'], { signal })
    if (result.isError) throw new Error('无法读取 EADP 资源目录。请确认 eadp CLI 已安装并可执行。')
    const data = JSON.parse(result.content)
    return describeCapabilities(data.resources, data.cliVersion)
  }

  async function execute(args, exec) {
    const command = inspectCommand(args)
    await initialize()
    const signal = combinedSignal(exec.signal)
    if (connecting) throw new Error('请先完成 EADP 登录。')
    const effectiveArgs = [...args]
    let target = null
    let credentials
    if (!command.local) {
      const names = command.pair ? [command.source, command.target] : [command.environment ?? currentEnvironment]
      if (names.some(environment => !isActive(environments.get(environment)))) {
        throw new Error(command.pair
          ? '请在 EADP 侧栏分别登录源环境和目标环境。'
          : '请先在 EADP 侧栏登录所需环境，再重试。')
      }
      target = names.join(' → ')
      credentials = Object.fromEntries(names.map(environment => {
        const { tokenEnv, token } = environments.get(environment)
        return [tokenEnv, token]
      }))
      if (!command.pair && !command.environment) effectiveArgs.push('--env', names[0])
    }
    running++
    const secrets = Object.values(credentials ?? {})
    const concealKeys = (value) => secrets.reduce((text, key) => text.replaceAll(key, '[已隐去的 API Key]'), value)
    const presentation = describeCommand(command, args)
    const finish = record(command.key, target, effectiveArgs.map(concealKeys), presentation)
    try {
      if (command.write) {
        const approval = ctx.get('approval')
        if (!exec.agent || !approval) throw new Error('此 DSH 会话没有可用的写入确认。')
        const outcome = await approval.request({
          agent: exec.agent, callId: exec.callId, toolName, signal,
          reason: '在 ' + target + ' 执行 EADP 正式变更（' + presentation.label + '）。',
        })
        if (outcome !== 'allowed-once') throw new Error('这次 EADP 变更未获确认。')
      }
      const workingDirectory = ctx.get('workingDirectory')
      const cwd = exec.agent && workingDirectory
        ? await workingDirectory.ensure(exec.agent, signal)
        : undefined
      const result = await run(effectiveArgs, { cwd, signal, sessionEnv: credentials, timeoutMs: command.timeoutMs })
      const content = concealKeys(result.content)
      if (result.isError) throw new Error(content)
      finish(true, target, content)
      return content
    } catch (error) {
      finish(false, undefined, error.message)
      throw error
    } finally {
      running--
    }
  }

  ctx.tools.register({
    name: toolName,
    description: '直接操作 EADP。参数是 eadp 后面的参数数组。用 ["resource","inspect"] 发现资源及其查询、明细、比较、写入或同步能力，按契约执行。权限、菜单、岗位、BPM 和 EAI 也有专用命令，缺少参数时用子命令 --help。测试 BPM 流程时优先用 bpm test cover --summary；发布或修复流程先预览。请用户在 EADP 侧栏登录所需环境，未指定环境时使用当前选中项。正式写入时先展示预览，再用 --apply 请求写入；rollback 本身就是写入。区分预览、实际写入和无须变更。写入成功但回查失败时，先报告已发生的变更和回查状态，避免重复提交。用户要求时附原始 JSON。',
    parameters: {
      type: 'object', additionalProperties: false, required: ['args'],
      properties: { args: { type: 'array', items: { type: 'string' }, description: '例如 ["resource","query","feature","--env","dev","--count"]。' } },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    presentResult: ({ args }, result) => {
      const text = result.content?.length === 1 && result.content[0].type === 'text' ? result.content[0].text : undefined
      if (typeof text !== 'string') return undefined
      const kind = result.isError ? undefined : describeCommand(inspectCommand(args), args).kind
      return resultCard(redactOutput(text), { kind, status: result.isError ? 'error' : 'success' })
    },
    execute: ({ args }, exec) => track(execute(args, exec)),
  })

  ctx.inject(['webServer'], web => registerRoutes(web, {
    state, resources, operation, operations: historyQuery,
    connect: (...args) => track(connect(...args)),
    save: (...args) => track(saveEnvironment(...args)),
    select: (...args) => track(select(...args)),
    disconnect: (environment, signal) => track(removeEnvironment(environment, false, signal)),
    remove: (environment, signal) => track(removeEnvironment(environment, true, signal)),
  }, lifecycle.signal))
}
