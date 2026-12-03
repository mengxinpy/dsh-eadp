import { readFileSync } from 'node:fs'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { brokerRequest, hostProfile } from './profile.mjs'

const host = hostProfile(process.argv[2])
const { version } = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
const server = new Server({ name: 'eadp', version }, {
  capabilities: { tools: {} },
  instructions: '环境地址、环境切换和最近操作可在右侧 EADP 面板管理，用 eadp_sidebar_link 打开。登录和正式写入确认在系统浏览器完成，用 eadp_open_panel 打开；不要在对话中询问或输入管理员密码。',
})

const tools = [
  {
    name: 'eadp_cli',
    description: '操作 EADP。用 ["resource","inspect"] 查询完整可操作项，子命令支持 --help。可查询或维护消息通知、基本配置、权限、菜单、BPM、EAI 等。正式变更先展示预览、得到用户同意，再执行 --apply；rollback 本身就是写入。正式变更需要用户在本机 EADP 面板确认。回答优先说明数量、关键字段、差异和变更结果。',
    inputSchema: {
      type: 'object', required: ['args'], additionalProperties: false,
      properties: { args: { type: 'array', items: { type: 'string', maxLength: 64000 }, minItems: 1, maxItems: 100 } },
    },
  },
  {
    name: 'eadp_open_panel',
    description: '打开本机 EADP 面板，供用户登录、管理环境、查看可操作项和操作记录，以及审批正式变更。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'eadp_sidebar_link',
    description: '生成右侧 EADP 面板的短效 URL。可保存环境地址、切换环境、查看操作记录。在用户要求打开侧栏时可在内置浏览器打开，或请用户把网址粘贴进右侧地址栏。登录和写入确认由用户在系统浏览器操作。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
]

server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }))
server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
  try {
    if (!tools.some(tool => tool.name === params.name)) throw new Error('没有这个 EADP 工具。')
    const text = await brokerRequest(host, params.name, params.arguments ?? {}, signal)
    return { content: [{ type: 'text', text }] }
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: error.message }] }
  }
})

await server.connect(new StdioServerTransport())
