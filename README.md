# EADP 管理插件（dsh-eadp-manager）

在对话中管理 EADP 的组织、员工和权限，维护消息通知、定时任务、流程等后台配置。右侧栏的 **dsh-eadp-manager** 标签页可查看环境、可操作项和最近操作，正式变更由用户确认后执行。

## 安装

**目标 EADP 环境须接入新版网关。** 插件通过新版网关登录、申请 API Key 和调用接口。

使用 DeepSeek Harness 0.2.0-rc.1 及以上（`>=0.2.0-rc.1 <0.3.0`），并安装 Node.js 22 或更高版本和上游 `eadp-cli`。要使用插件 0.2.14 新增的流程测试、发布与修复、岗位及权限命令，使用 `eadp --version` 确认 CLI 为 0.13.24 或更新版本。可以运行 `npm install -g eadp-cli@0.13.24` 安装该版本，若插件配置了绝对路径也需确认它指向新版 CLI。

在 DSH 打开「设置 → 插件管理 → 添加插件」，粘贴下方命令里的安装包地址，安装时选择「立即启用」。也可以用终端下载到桌面 profile，再在「已安装插件」中启用。

```sh
dsh plugin --profile desktop add https://cdn.jsdelivr.net/gh/mengxinpy/dsh-eadp@dsh-eadp-manager-v0.2.14/dist/dsh-eadp-manager-0.2.14.tgz
```

Web profile 将命令里的 `desktop` 换成 `web`。启用后，在右侧栏打开 **dsh-eadp-manager** 标签页。[GitHub 安装包](https://github.com/mengxinpy/dsh-eadp/releases/download/dsh-eadp-manager-v0.2.14/dsh-eadp-manager-0.2.14.tgz)

从 `dsh-eadp` 升级时，在「已安装插件」卸载旧包，再在原 profile 安装并启用 `dsh-eadp-manager`，即可继续使用已保存的环境和操作记录。

插件优先使用配置项 `config.executable` 或环境变量 `EADP_EXECUTABLE` 指定的 CLI 绝对路径。macOS 默认查找 Homebrew 路径及 DSH 的 `PATH`。Windows 查找 DSH 的 `PATH` 和当前用户的 npm 目录，支持 `eadp.exe` 及 npm 安装的 `eadp.cmd`。

## Codex 与 WorkBuddy

**dsh-eadp-manager 0.1.9** 为两款客户端提供同一份安装包。Codex 从本地插件源安装，WorkBuddy 使用本地自定义 MCP 连接器。右侧面板支持登录授权、过期续期、环境管理、打开门户、操作记录筛选和结果预览，以及分组搜索可操作项。[下载安装包](https://github.com/mengxinpy/dsh-eadp/releases/download/eadp-agent-v0.1.9/eadp-agent-0.1.9.zip) · [安装步骤](agent/README.md) · [更新说明](https://github.com/mengxinpy/dsh-eadp/releases/tag/eadp-agent-v0.1.9)

## 登录与操作

- 在 EADP 侧栏输入域名或粘贴浏览器中的门户网址，再填管理员账号、密码和失效日期。插件会自动识别门户域名，在后台验证管理员身份、申请访问凭据并配置 CLI。
- 账号对应多个租户或触发平台验证时，在侧栏填写租户代码、图形验证码或手机验证码。
- 可要求 AI「查询当前环境的功能项总数」或「比较 dev 和 test 的菜单差异」。跨环境操作需要在侧栏分别登录源环境和目标环境。
- 「可操作项」按业务分组，可搜索资源和专用命令。内置基础应用资源包括消息模板、通知群组、预警配置、定时任务、权限对象、数据权限类型和租户查询，消息模板支持按编码查看详情。通过 `EADP_CONFIG_DIR` 配置目录下的 `contracts` 也可加载经过 CLI 校验的本地资源契约。
- 流程支持查看审批执行人，以及只读预测路径、审批人和分支覆盖率。发布与修复默认预览，正式执行后可查看批次和回查情况。岗位支持查询空岗和成员，分配或撤销关系前可先预览。
- 资源写入、同步、权限变更和流程配置可以先预览。正式执行和回滚会通过 DSH 发起单次确认。需用 `--out` 写入本地文件的操作，例如流程图导出，从终端运行 CLI。
- 高亮卡片表示当前使用的环境。左右滑动并点击卡片可以查看环境信息、选用、重新登录、退出登录或删除。退出登录会移除本机凭据并保留环境地址。删除环境会同时移除地址和本机凭据。
- Key 保存在 DSH profile 的本地文件 `eadp/connections.json` 中，失效前重启 DSH 仍可使用。管理员密码只用于本次认证。使用旧版 macOS 钥匙串的用户升级后需要重新添加环境并登录。侧栏显示失效日期，所选日期当天起需要重新登录。
- 点击「最近操作」标题可收起整组记录，再点一次可恢复。展开后可按类型和时间筛选，点击单条记录可查看数量、记录预览、变更摘要或错误原因。「原始输出」可核对 JSON 和命令参数。CLI 操作日志及回滚记录位于本次运行的临时配置目录。

插件通过本机 CLI 执行，实际可用的资源和子命令取决于 CLI 版本。平台签发的凭据按所选日期失效。

[eadp-cli 上游源码](https://github.com/paulfrom/eadp-cli)

## 本地验证

运行 `npm test` 验证命令边界、登录验权与侧栏接口。运行 `npm pack` 生成可安装的本地包。

## 发布约定

每次插件有改动都递增 `package.json` 的版本号。运行测试，再用 `npm pack --pack-destination dist` 生成 `dist/dsh-eadp-manager-<版本>.tgz`，更新 README 里的 jsDelivr 安装命令。提交代码和安装包后，使用 `scripts/build-market-index.mjs` 将市场索引指向这次发布的提交。推送 GitHub 后验证 CDN 安装命令。
