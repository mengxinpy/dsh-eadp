# dsh-eadp-manager 内部版

适用于本机 Codex 和 WorkBuddy。可在对话中管理组织、员工、权限与后台配置。右侧面板提供环境管理、可筛选的操作记录与结果摘要，以及可搜索的能力清单。登录和正式写入确认在系统浏览器中完成。

## 安装

**目标 EADP 环境须接入新版网关。** 插件通过新版网关登录、申请 API Key 和调用接口。

下载并解压到固定目录。在含 `setup.mjs` 的目录执行对应客户端的安装步骤。安装包包含 MCP 运行时和面板资源。使用 Node.js 22 或更新版本。插件 0.1.8 的流程测试、发布与修复、岗位及权限新命令需要 `eadp-cli` 0.13.24 或更新版本。[下载 0.1.8 安装包](https://github.com/mengxinpy/dsh-eadp/releases/download/eadp-agent-v0.1.8/eadp-agent-0.1.8.zip)

```sh
npm install -g eadp-cli@0.13.24
```

### Codex

在解压目录内添加本地插件源并安装。

```sh
codex plugin marketplace add .
codex plugin add dsh-eadp-manager@eadp-internal
```

若已安装旧版 `eadp@eadp-internal`，先移除旧插件和旧的 `eadp-internal` 本地插件源，再执行以上命令。

重开会话。如果版本不支持本地插件源，或 Codex 桌面版找不到 Node.js，可执行 `node setup.mjs codex` 生成 MCP 配置，把输出加入当前 Codex 的 `config.toml`，再重开会话。两种安装方式选一种。

### WorkBuddy

在解压目录执行 `node setup.mjs workbuddy`。在「连接器 → 自定义连接器」中使用输出的 MCP JSON。已有连接器时，合并 `mcpServers` 中的 `dsh-eadp-manager` 项，升级时用它替换原来的 `eadp` 项。企业版需允许本地自定义连接器。

若需要指定 CLI 路径，在 `node setup.mjs codex` 或 `node setup.mjs workbuddy` 后追加当前系统的 `eadp` 绝对路径。macOS 可以用 `command -v eadp` 查看，Windows 可以用 `where.exe eadp` 查看。

## 使用

1. 首次授权 CLI 时，在对话中说「打开 EADP 面板授权」。在系统浏览器输入地址、管理员账号和密码，选择失效日期。如平台需要，再选择租户或输入验证码。授权后，本机会保留 API Key。
2. 在对话中说「在右侧打开 EADP」。Codex 使用 Browser 标签页，WorkBuddy 使用「+ → 打开浏览器」。也可在 60 秒内把生成的地址粘贴到右侧浏览器。标签页名为 **dsh-eadp-manager**，点「登录门户」会打开所选环境的门户登录页，展开最近操作可直接查看摘要和表格。
3. 试一句「列出 EADP 可操作项」或「查询消息模板」。工具默认返回摘要和表格，需要完整查询结果时可请求 JSON。正式写入须在系统浏览器确认，确认有效期为 45 秒。

Codex 和 WorkBuddy 各自保留环境与操作记录，默认位于 `~/.eadp-agent/codex` 和 `~/.eadp-agent/workbuddy`。`EADP_AGENT_HOME` 可指定其他本机目录。管理员密码和验证码仅用于登录调用，MCP 没有登录接口。请在系统浏览器手动填写登录表单和确认写入。

## 从源码构建

在仓库根目录执行以下命令。构建会复用仓库里的 DSH 插件核心和管理面板，需要系统提供 `zip` 命令。安装包与 SHA-256 校验文件位于 `agent/dist/`。

```sh
cd agent
npm ci
npm run release
```
