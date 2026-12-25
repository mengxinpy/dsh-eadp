import { readFileSync } from 'node:fs'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { brokerRequest, hostProfile } from './profile.mjs'
import { describeCapabilities, describeCommand, inspectCommand } from './core/lib/commands.mjs'
import { describeResult } from './core/lib/result-view.mjs'

const host = hostProfile(process.argv[2])
const { name, version } = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
const server = new Server({ name, version }, {
  capabilities: { tools: {} },
  instructions: '用 eadp_sidebar_link 打开右侧面板，管理环境、打开所选环境的门户和查看最近操作。请用户本人在侧栏登录授权或重新授权。正式写入用 eadp_open_panel 在系统浏览器确认。不要索取、读取或代填密码和验证码。',
})

const tools = [
  {
    name: 'eadp_cli',
    description: '操作 EADP。用 ["resource","inspect"] 查询完整可操作项，子命令支持 --help。结果默认显示摘要和表格，需要完整字段时可指定 format=json。正式变更先展示预览并取得用户同意，再用 --apply 发起写入确认；rollback 本身就是写入。若流程写入成功但回查未通过，先报告已发生的变更，切勿为回查或切换返回格式重复提交。',
    inputSchema: {
      type: 'object', required: ['args'], additionalProperties: false,
      properties: {
        args: { type: 'array', items: { type: 'string', maxLength: 64000 }, minItems: 1, maxItems: 100 },
        format: { type: 'string', enum: ['summary', 'json'], default: 'summary' },
      },
    },
  },
  {
    name: 'eadp_open_panel',
    description: '打开系统浏览器，供用户授权 EADP CLI 访问所选环境，或确认一次正式写入。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'eadp_sidebar_link',
    description: '生成右侧 EADP 面板的短效 URL。可保存环境地址、切换环境、查看操作记录。在用户要求打开侧栏时可在内置浏览器打开，或请用户把网址粘贴进右侧地址栏。用户可在侧栏登录并授权 CLI，正式写入仍在系统浏览器确认。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
]

function cell(value) {
  return String(value ?? '—').replace(/\s+/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[\\|`*_\[\]~]/g, '\\$&')
}

function table(columns, rows) {
  const line = values => '| ' + values.map(cell).join(' | ') + ' |'
  return [line(columns), line(columns.map(() => '---')), ...rows.map(line)].join('\n')
}

function present(text, args, status) {
  const [command, action] = Array.isArray(args) ? args : []
  if (status === 'success' && command === 'resource' && action === 'inspect' && args.length === 2) {
    let payload
    try { payload = JSON.parse(text) } catch { /* Let the normal renderer handle CLI text. */ }
    if (Array.isArray(payload?.resources)) {
      const resources = describeCapabilities(payload.resources, payload.cliVersion)
      return '**可操作项（' + resources.length + ' 项）**\n\n' + table(['分组', '资源', '标识', '操作'],
        resources.map(item => [item.group, item.label, item.name, item.actions?.join('、')]))
    }
  }
  const kind = status === 'success' ? describeCommand(inspectCommand(args), args).kind : undefined
  const view = describeResult(text, { kind, status })
  if (!view) return text
  return [
    '**' + cell(view.title) + '**',
    view.fields.map(([name, value]) => '- **' + cell(name) + '** ' + cell(value)).join('\n'),
    view.table && table(view.table.columns, view.table.rows),
    view.table?.remaining > 0 && '另有 ' + view.table.remaining + ' 条结果。',
  ].filter(Boolean).join('\n\n')
}

server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }))
server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
  const input = params.arguments ?? {}
  const isCli = params.name === 'eadp_cli'
  try {
    if (!tools.some(tool => tool.name === params.name)) throw new Error('没有这个 EADP 工具。')
    const { format, ...cliInput } = input
    if (isCli && format !== undefined && format !== 'summary' && format !== 'json') throw new Error('format 须为 summary 或 json。')
    const text = await brokerRequest(host, params.name, isCli ? cliInput : input, signal)
    return { content: [{ type: 'text', text: isCli && format !== 'json' ? present(text, input.args, 'success') : text }] }
  } catch (error) {
    const text = isCli && input.format !== 'json' ? present(error.message, input.args, 'error') : error.message
    return { isError: true, content: [{ type: 'text', text }] }
  }
})

await server.connect(new StdioServerTransport())
