import { isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

const [host, executable = process.env.EADP_EXECUTABLE] = process.argv.slice(2)
if (!['codex', 'workbuddy'].includes(host) || executable && !isAbsolute(executable)) {
  console.error('用法  node setup.mjs codex|workbuddy [eadp CLI 绝对路径]')
  process.exit(1)
}
const command = process.execPath
const args = [fileURLToPath(new URL('./plugins/eadp/runtime/mcp.mjs', import.meta.url)), host]
const env = executable ? { EADP_EXECUTABLE: executable } : undefined
if (host === 'workbuddy') {
  console.log(JSON.stringify({ mcpServers: { 'dsh-eadp-manager': { type: 'stdio', command, args, env, timeout: 120000 } } }, null, 2))
} else {
  console.log('[mcp_servers.eadp]')
  console.log('command = ' + JSON.stringify(command))
  console.log('args = ' + JSON.stringify(args))
  console.log('tool_timeout_sec = 120')
  if (env) console.log('\n[mcp_servers.eadp.env]\nEADP_EXECUTABLE = ' + JSON.stringify(executable))
}
