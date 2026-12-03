window.__ModuleLoader__.load({
  id: 'dsh-eadp-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const tabId = 'dsh-eadp'
    const title = () => 'dsh-eadp-manager'
    const subtitle = '组织人员、权限与平台配置'
    const prefix = '/api/plugins/eadp'
    const clock = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium' })
    const calendar = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    })

    function dateIn(days) {
      const today = Date.parse(calendar.format())
      return new Date(today + days * 86400000).toISOString().slice(0, 10)
    }

    function abandon(id) {
      if (!id) return
      void fetch(prefix + '/login/cancel', {
        method: 'POST', keepalive: true,
        headers: { 'X-DSH-EADP': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      }).catch(() => {})
    }

    async function request(path, signal, body) {
      const options = { signal, cache: 'no-store', headers: { 'X-DSH-EADP': '1' } }
      if (body !== undefined) {
        options.method = 'POST'
        options.headers['Content-Type'] = 'application/json'
        options.body = JSON.stringify(body)
      }
      const response = await fetch(prefix + path, options)
      const result = await response.json().catch(() => null)
      if (!response.ok || result == null || result.ok === false) {
        throw new Error(typeof result?.error === 'string' ? result.error : 'EADP 服务请求失败（HTTP ' + response.status + '）')
      }
      return result
    }

    const iconPaths = {
      environment: 'M5 4h14a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm0 9h14a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2Zm2-5.5h.01m0 9h.01',
      history: 'M3 12a9 9 0 1 0 2.6-6.4L3 8m0-5v5h5m4-1v5l3 2',
      catalog: 'M3.5 4h6v6h-6zm11 0h6v6h-6zm-11 10h6v6h-6zm11 0h6v6h-6z',
      plus: 'M12 5v14M5 12h14',
      login: 'M13 4h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5M3 12h12m-5-5 5 5-5 5',
      logout: 'M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m-2-8h12m-5-5 5 5-5 5',
      delete: 'M4 6h16M9 6V4h6v2M6 6l1 14h10l1-14M10 10v6m4-6v6',
      check: 'm5 12 4 4L19 6',
      error: 'M12 7v6m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
      chevron: 'm9 6 6 6-6 6',
      read: 'M15 10a5 5 0 1 1-10 0 5 5 0 0 1 10 0Zm-1.5 3.5L20 20',
      preview: 'M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Zm12 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
      write: 'm14 6 4 4M4 20l4.5-1 11-11a2.8 2.8 0 0 0-4-4l-11 11L4 20Z',
      help: 'M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
      save: 'M5 4h12l3 3v13H4V5a1 1 0 0 1 1-1Zm3 0v5h7V4M8 20v-7h8v7',
      portal: 'M8.5 15.5 15.5 8.5M9.8 8.5h5.7v5.7',
    }

    function Icon({ name, size = 15, className }) {
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', className,
        'aria-hidden': true, focusable: false,
      }, h('path', { d: iconPaths[name] }))
    }

    // 包内静态资源按 immutable 缓存一年，URL 不带指纹就永远拿到旧图标；发版时同步改这里。
    // 图标由插件自己的 /icon.svg 路由提供（带内容指纹，绕开宿主 assets 路由与缓存）
    const ICON_URL = '/api/plugins/eadp/icon.svg'

    function BrandIcon({ size = 22 } = {}) {
      return h('img', {
        src: ICON_URL, width: size, height: size,
        alt: '', 'aria-hidden': true, draggable: false, style: { display: 'block', flex: 'none' },
      })
    }
    const brandLabel = () => h('span', { title: title(), style: { display: 'inline-flex', alignItems: 'center', gap: 3 } },
      h(BrandIcon), title())
    const heading = (icon, label) => h('h3', null, h(Icon, { name: icon }), label)
    const statusLabels = { running: '执行中', success: '成功', error: '失败' }
    const opKinds = [['', '全部类型'], ['environment', '环境'], ['read', '查询'], ['preview', '预览'], ['write', '写入'], ['help', '帮助']]
    const opRanges = [['all', '全部时间'], ['today', '今天'], ['7d', '近 7 天'], ['30d', '近 30 天']]
    function rangeStart(range) {
      if (range === 'today') { const day = new Date(); day.setHours(0, 0, 0, 0); return day.getTime() }
      if (range === '7d') return Date.now() - 7 * 86400000
      if (range === '30d') return Date.now() - 30 * 86400000
      return undefined
    }
    const adminLabels = { GlobalAdmin: '全局管理员', TenantAdmin: '租户管理员' }
    const adminLabel = type => adminLabels[type] ?? '管理员'

    const css = `
      .dsh-eadp-panel{--ep-line:color-mix(in srgb,currentColor 13%,transparent);--ep-tint:color-mix(in srgb,currentColor 4%,transparent);--ep-brand:var(--dsw-alias-text-brand,light-dark(#315ec4,#9ebcff));--ep-brand-bg:color-mix(in srgb,var(--ep-brand) 10%,transparent);--ep-green:var(--dsw-alias-text-success,light-dark(#23764f,#86d4ab));--ep-red:var(--dsw-alias-text-error,light-dark(#ae3137,#ffafad));--ep-amber:light-dark(#8a580e,#f3c981);--ep-admin-global:light-dark(#7c3aed,#c4b5fd);--ep-admin-tenant:light-dark(#0f766e,#5eead4);container-type:inline-size;box-sizing:border-box;overflow:auto;height:100%;padding:12px;color:inherit;font:inherit;font-size:13px;line-height:1.5}
      .dsh-eadp-panel *{box-sizing:border-box}
      .dsh-eadp-panel h2,.dsh-eadp-panel h3,.dsh-eadp-panel p,.dsh-eadp-panel ol,.dsh-eadp-panel ul{margin:0}
      .dsh-eadp-panel h2,.dsh-eadp-panel h3{display:flex;align-items:center;gap:8px;min-width:0;font-weight:650}
      .dsh-eadp-panel h2{font-size:18px}.dsh-eadp-panel h3{font-size:13px}
      .dsh-eadp-panel svg{flex:none}
      .dsh-eadp-panel .ep-header{min-height:36px;padding:0 2px 2px}
      .dsh-eadp-panel .ep-heading{display:flex;align-items:center;gap:8px;min-width:0}
      .dsh-eadp-panel .ep-subtitle{display:block;font-size:11px;line-height:1.4}
      .dsh-eadp-panel .ep-op-icon{display:inline-grid;flex:none;place-items:center;border-radius:7px;color:var(--ep-brand);background:var(--ep-brand-bg)}
      .dsh-eadp-panel .ep-card{margin-top:10px;border:1px solid var(--ep-line);border-radius:10px;min-width:0}
      .dsh-eadp-panel .ep-card-head{min-height:42px;padding:7px 10px}
      .dsh-eadp-panel .ep-card-head h3>svg{color:var(--ep-brand)}
      .dsh-eadp-panel .ep-capability-heading{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .dsh-eadp-panel .ep-doc-link{color:var(--ep-brand);font-size:12px;text-decoration:none}
      .dsh-eadp-panel .ep-doc-link:hover{text-decoration:underline}
      .dsh-eadp-panel .ep-doc-link:focus-visible{outline:2px solid var(--ep-brand);outline-offset:2px}
      .dsh-eadp-panel .ep-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
      .dsh-eadp-panel .ep-actions{display:flex;gap:5px;flex-wrap:wrap;margin-top:7px}
      .dsh-eadp-panel button,.dsh-eadp-panel input{font:inherit;color:inherit;background:transparent;border:1px solid var(--ep-line);border-radius:6px;padding:4px 8px}
      .dsh-eadp-panel button{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-height:28px;font-size:12px;cursor:pointer}
      .dsh-eadp-panel button:hover:enabled,.dsh-eadp-panel summary:hover{background:color-mix(in srgb,currentColor 7%,transparent)}
      .dsh-eadp-panel button:disabled{opacity:.48;cursor:default}
      .dsh-eadp-panel .ep-primary{color:var(--ep-brand);border-color:color-mix(in srgb,var(--ep-brand) 24%,transparent);background:var(--ep-brand-bg)}
      .dsh-eadp-panel .ep-danger{color:var(--ep-red)}
      .dsh-eadp-panel button:focus-visible,.dsh-eadp-panel input:focus-visible,.dsh-eadp-panel summary:focus-visible{outline:2px solid var(--ep-brand);outline-offset:2px}
      .dsh-eadp-panel .ep-login{display:grid;gap:9px;padding:10px;border-top:1px solid var(--ep-line)}
      .dsh-eadp-panel .ep-login label{display:grid;gap:4px;font-size:12px}
      .dsh-eadp-panel .ep-login input{width:100%;min-width:0;height:34px}
      .dsh-eadp-panel .ep-login img{max-width:100%;height:34px;object-fit:contain;object-position:left}
      .dsh-eadp-panel .ep-muted,.dsh-eadp-panel small,.dsh-eadp-panel .ep-meta{opacity:.72}
      .dsh-eadp-panel .ep-feedback{display:flex;align-items:flex-start;gap:6px;margin-top:7px;padding:7px 9px;border-radius:7px;background:var(--ep-tint);overflow-wrap:anywhere}
      .dsh-eadp-panel .ep-feedback svg{margin-top:2px}
      .dsh-eadp-panel [role=alert],.dsh-eadp-panel [data-state=error]{color:var(--ep-red)}
      .dsh-eadp-panel ul,.dsh-eadp-panel ol{list-style:none;padding:0}
      .dsh-eadp-panel li{overflow-wrap:anywhere;border-top:1px solid var(--ep-line)}
      .dsh-eadp-panel .ep-resource,.dsh-eadp-panel .ep-empty{padding:8px 10px}
      .dsh-eadp-panel .ep-strip-controls{display:flex;align-items:center;gap:4px}
      .dsh-eadp-panel .ep-scroll-button{width:26px;min-height:26px;padding:0}
      .dsh-eadp-panel .ep-open-portal{display:inline-flex;align-items:center;justify-content:center;width:26px;min-height:26px;border:1px solid var(--ep-line);border-radius:6px;color:inherit;text-decoration:none;opacity:.9}
      .dsh-eadp-panel .ep-open-portal:hover{background:color-mix(in srgb,currentColor 7%,transparent);opacity:1}
      .dsh-eadp-panel .ep-open-portal:focus-visible{outline:2px solid var(--ep-brand);outline-offset:2px}
      .dsh-eadp-panel .ep-scroll-button[data-direction=left] svg{transform:rotate(180deg)}
      .dsh-eadp-panel .ep-env-strip{position:relative;display:flex;gap:8px;overflow-x:auto;overscroll-behavior-x:contain;scroll-snap-type:x mandatory;scroll-padding-inline:10px;scrollbar-width:thin;padding:3px 10px 8px}
      .dsh-eadp-panel .ep-env-strip li{flex:0 0 clamp(94px,40cqw,116px);min-width:0;border:0;scroll-snap-align:start}
      .dsh-eadp-panel .ep-env-tile{display:flex;flex-direction:column;align-items:flex-start;justify-content:space-between;width:100%;aspect-ratio:1;min-height:116px;padding:9px;border-radius:9px;text-align:start;background:var(--ep-tint)}
      .dsh-eadp-panel .ep-env-tile[aria-current=true]{border-color:var(--ep-brand);background:var(--ep-brand-bg)}
      .dsh-eadp-panel .ep-env-tile[aria-current=true]:hover:enabled{background:color-mix(in srgb,var(--ep-brand) 15%,transparent)}
      .dsh-eadp-panel .ep-env-tile[aria-pressed=true]:not([aria-current=true]){border-color:currentColor;border-style:dashed}
      .dsh-eadp-panel .ep-env-tile-icon{display:grid;place-items:center;width:29px;height:29px;border-radius:7px;color:var(--ep-brand);background:var(--ep-brand-bg)}
      .dsh-eadp-panel .ep-env-tile-text{width:100%;min-width:0}
      .dsh-eadp-panel .ep-env-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-bottom:4px;font-size:13px}
      .dsh-eadp-panel .ep-env-detail{border-top:1px solid var(--ep-line);padding:8px 10px 10px;overflow-wrap:anywhere}
      .dsh-eadp-panel .ep-meta{display:block;font-size:11px}
      .dsh-eadp-panel .ep-status,.dsh-eadp-panel .ep-resource-actions span{display:inline-flex;align-items:center;gap:3px;white-space:nowrap;font-size:11px;border-radius:5px;background:var(--ep-tint);padding:1px 5px}
      .dsh-eadp-panel .ep-status[data-state=success]{color:var(--ep-green)}
      .dsh-eadp-panel .ep-status[data-state=running]{color:var(--ep-amber)}
      .dsh-eadp-panel .ep-env-badges{display:flex;flex-wrap:wrap;gap:3px}
      .dsh-eadp-panel .ep-history-title>button{display:flex;justify-content:space-between;width:100%;padding:8px 10px;min-height:42px;border:0;border-radius:9px;color:inherit;font-size:inherit;font-weight:inherit;text-align:start}
      .dsh-eadp-panel .ep-history-title>button>span{display:flex;align-items:center;gap:8px}
      .dsh-eadp-panel .ep-history-title .ep-chevron{opacity:.68}
      .dsh-eadp-panel .ep-history-title button[aria-expanded=true] .ep-chevron{transform:rotate(90deg)}
      .dsh-eadp-panel .ep-filter{display:flex;gap:4px;flex-wrap:wrap;padding:0 10px 8px}
      .dsh-eadp-panel .ep-filter select{font-size:11px;padding:2px 4px;border:1px solid var(--ep-line);border-radius:6px;background:transparent;color:inherit}
      .dsh-eadp-panel .ep-admin{display:inline-flex;align-items:center;font-size:11px;border-radius:5px;padding:1px 5px;white-space:nowrap}
      .dsh-eadp-panel .ep-admin[data-admin=GlobalAdmin]{color:var(--ep-admin-global);background:color-mix(in srgb,var(--ep-admin-global) 14%,transparent)}
      .dsh-eadp-panel .ep-admin[data-admin=TenantAdmin]{color:var(--ep-admin-tenant);background:color-mix(in srgb,var(--ep-admin-tenant) 14%,transparent)}
      .dsh-eadp-panel .ep-resource-actions{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
      .dsh-eadp-panel .ep-capabilities input{display:block;width:calc(100% - 20px);margin:0 10px 8px}
      .dsh-eadp-panel .ep-capability-group{border-top:1px solid var(--ep-line)}
      .dsh-eadp-panel .ep-capability-group>summary{padding:7px 10px;cursor:pointer;font-size:12px;font-weight:650}
      .dsh-eadp-panel .ep-capability-group .ep-resource{padding-inline-start:17px}
      .dsh-eadp-panel .ep-details>summary{display:flex;align-items:center;gap:6px;padding:8px 10px;cursor:pointer;list-style:none}
      .dsh-eadp-panel .ep-details>summary::-webkit-details-marker{display:none}
      .dsh-eadp-panel .ep-details[open]>summary{background:var(--ep-tint)}
      .dsh-eadp-panel .ep-details>summary .ep-chevron{opacity:.68}
      .dsh-eadp-panel .ep-details[open]>summary .ep-chevron{transform:rotate(90deg)}
      .dsh-eadp-panel .ep-op-icon{width:25px;height:25px}
      .dsh-eadp-panel .ep-op-icon[data-kind=write]{color:var(--ep-amber);background:color-mix(in srgb,var(--ep-amber) 11%,transparent)}
      .dsh-eadp-panel .ep-op-content{min-width:0;flex:1}
      .dsh-eadp-panel .ep-op-content strong{display:block;font-weight:600}
      .dsh-eadp-panel .ep-output{padding:7px 8px;max-height:260px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:11px/1.5 ui-monospace,monospace;margin:4px 0 0;border-radius:6px;background:var(--ep-tint)}
      .dsh-eadp-panel .ep-detail-body{display:grid;grid-template-columns:minmax(0,1fr);gap:7px;padding:8px 10px 10px}
      .dsh-eadp-panel .ep-result-view{min-width:0;display:grid;gap:6px;overflow-wrap:anywhere}
      .dsh-eadp-panel .ep-result-fields{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:3px 9px;margin:0;font-size:12px}
      .dsh-eadp-panel .ep-result-fields dt{opacity:.72}
      .dsh-eadp-panel .ep-result-fields dd{margin:0}
      .dsh-eadp-panel .ep-result-table{min-width:0;overflow-x:auto;border:1px solid var(--ep-line);border-radius:6px}
      .dsh-eadp-panel .ep-result-table table{width:100%;border-collapse:collapse;font-size:12px;text-align:start}
      .dsh-eadp-panel .ep-result-table th,.dsh-eadp-panel .ep-result-table td{padding:4px 6px;vertical-align:top;text-align:start}
      .dsh-eadp-panel .ep-result-table thead{background:var(--ep-tint)}
      .dsh-eadp-panel .ep-result-table td{border-top:1px solid var(--ep-line);min-width:3em}
      .dsh-eadp-panel .ep-result-raw{min-width:0;border-top:1px solid var(--ep-line);padding-top:4px}
      .dsh-eadp-panel .ep-result-raw>summary{cursor:pointer;padding:3px 0;font-size:12px}
      .dsh-eadp-panel .ep-result-raw>div+div{margin-top:7px}
      .dsh-eadp-panel{--ep-violet:light-dark(#673a96,#d3b6ff);--ep-teal:light-dark(#126c66,#8be2d5);--ep-canvas:color-mix(in srgb,var(--ep-brand) 4%,transparent)}
      .dsh-eadp-panel .ep-heading>div{min-width:0}
      .dsh-eadp-panel .ep-heading h2{font-size:clamp(14px,6cqw,19px);overflow-wrap:anywhere;letter-spacing:-.025em}
      .dsh-eadp-panel .ep-capabilities input{background:var(--ep-canvas);min-height:31px}
      .dsh-eadp-panel .ep-capability-group>summary{display:flex;align-items:center;gap:7px;list-style:none;min-height:35px;color:var(--ep-brand)}
      .dsh-eadp-panel .ep-capability-group>summary::-webkit-details-marker{display:none}
      .dsh-eadp-panel .ep-capability-group[open]>summary{background:var(--ep-brand-bg)}
      .dsh-eadp-panel .ep-capability-group[open]>summary svg{transform:rotate(90deg)}
      .dsh-eadp-panel .ep-group-count{margin-inline-start:auto;font-variant-numeric:tabular-nums}
      .dsh-eadp-panel .ep-capability-group>ul{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,210px),1fr));gap:7px;padding:8px;background:var(--ep-canvas)}
      .dsh-eadp-panel .ep-capability-group .ep-resource{min-width:0;padding:8px;border:1px solid var(--ep-line);border-radius:8px;background:var(--dsw-alias-surface-primary,light-dark(#fff,#242632))}
      .dsh-eadp-panel .ep-resource .ep-row{gap:4px 6px}
      .dsh-eadp-panel .ep-resource-actions span{--ep-action:var(--ep-brand);border:1px solid color-mix(in srgb,var(--ep-action) 21%,transparent);background:color-mix(in srgb,var(--ep-action) 10%,transparent);color:var(--ep-action)}
      .dsh-eadp-panel .ep-resource-actions :is([data-action=compare],[data-action$=" compare"],[data-action$=" detail"]){--ep-action:var(--ep-violet)}
      .dsh-eadp-panel .ep-resource-actions :is([data-action=sync],[data-action$=" sync"],[data-action$=" export"]){--ep-action:var(--ep-teal)}
      .dsh-eadp-panel .ep-resource-actions :is([data-action=write],[data-action=rollback],[data-action$=" create"],[data-action$=" configure"],[data-action*=" apply"],[data-action*=" assign"],[data-action*=" revoke"],[data-action$=" import"]){--ep-action:var(--ep-amber)}
      .dsh-eadp-panel .ep-result-view{--ep-result:var(--ep-brand);padding:8px;border:1px solid color-mix(in srgb,var(--ep-result) 24%,var(--ep-line));border-radius:8px;background:color-mix(in srgb,var(--ep-result) 5%,transparent)}
      .dsh-eadp-panel .ep-result-view[data-kind=preview]{--ep-result:var(--ep-violet)}
      .dsh-eadp-panel .ep-result-view[data-kind=write]{--ep-result:var(--ep-green)}
      .dsh-eadp-panel .ep-result-view[data-state=error]{--ep-result:var(--ep-red)}
      .dsh-eadp-panel .ep-result-title{color:var(--ep-result);border-inline-start:3px solid currentColor;padding-inline-start:7px}
      .dsh-eadp-panel .ep-result-fields{grid-template-columns:repeat(auto-fit,minmax(min(100%,90px),1fr));gap:5px}
      .dsh-eadp-panel .ep-field{min-width:0;padding:5px 7px;border:1px solid var(--ep-line);border-radius:6px}
      .dsh-eadp-panel .ep-field dd{font-weight:650;font-variant-numeric:tabular-nums}
      .dsh-eadp-panel .ep-result-table thead{background:color-mix(in srgb,var(--ep-result) 11%,transparent);color:var(--ep-result)}
      .dsh-eadp-panel .ep-result-table tbody tr:nth-child(even){background:var(--ep-tint)}
      .dsh-eadp-panel .ep-output [data-json=key]{color:var(--ep-brand)}
      .dsh-eadp-panel .ep-output [data-json=string]{color:var(--ep-green)}
      .dsh-eadp-panel .ep-output [data-json=number]{color:var(--ep-violet)}
      .dsh-eadp-panel .ep-output [data-json=literal]{color:var(--ep-amber)}
      @container (max-width: 240px){.dsh-eadp-panel .ep-card-head,.dsh-eadp-panel .ep-details>summary{padding-inline:7px}.dsh-eadp-panel .ep-details>summary .ep-status svg{display:none}}
    `

    // 服务端已把操作输出截到 8 KB；缩进展开后可能成倍放大，超过上限就退回原始文本，避免面板里塞入超长内容。
    const prettyCharLimit = 24_000
    const prettyLineLimit = 600

    // 只美化对象和数组：单个数字、字符串、true/null 不是可读的 JSON 文档，原样显示更贴近 CLI 输出。
    function prettyValue(text) {
      try {
        let unsafeNumbers = false
        const parsed = JSON.parse(text, (_key, value) => {
          if (typeof value === 'number' &&
              (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value))) unsafeNumbers = true
          return value
        })
        return !unsafeNumbers && parsed !== null && typeof parsed === 'object' ? JSON.stringify(parsed, null, 2) : null
      } catch {
        return null
      }
    }

    function prettyOutput(output, status) {
      const text = output === undefined || output === null ? '' : String(output)
      if (!text.trim()) return status === 'running' ? '执行中…' : '暂无输出。'
      if (text.length > prettyCharLimit) return text
      let formatted = prettyValue(text)
      if (formatted === null && text.includes('\n')) {
        formatted = text.split('\n').map(line => {
          const trimmed = line.trim()
          if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return line
          return prettyValue(trimmed) ?? line
        }).join('\n')
      }
      if (formatted === null || formatted.length > prettyCharLimit ||
          formatted.split('\n').length > prettyLineLimit) return text
      return formatted
    }

    function jsonTokens(text) {
      if (text.length > prettyCharLimit || !/(?:^|\n)\s*[\[{]/.test(text)) return text
      const tokens = []
      let end = 0
      for (const token of text.matchAll(/("(?:\\.|[^"\\])*")|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g)) {
        tokens.push(text.slice(end, token.index))
        end = token.index + token[0].length
        const type = token[1] ? (/^\s*:/.test(text.slice(end)) ? 'key' : 'string') : token[2] ? 'number' : 'literal'
        tokens.push(h('span', { key: token.index, 'data-json': type }, token[0]))
      }
      tokens.push(text.slice(end))
      return tokens
    }

    function OperationResult({ detail }) {
      const view = detail.resultView
      const table = view?.table
      const hasArgs = detail.args?.length > 0
      const rawOutput = () => h('pre', { className: 'ep-output' }, jsonTokens(prettyOutput(detail.output, detail.status)))
      const shortText = typeof detail.output === 'string' && detail.output.length <= 240 && !detail.output.includes('\n')
      return h(React.Fragment, null,
        view ? h('div', { className: 'ep-result-view', 'data-state': detail.status, 'data-kind': detail.kind },
          h('strong', { className: 'ep-result-title' }, view.title),
          view.fields.length > 0 && h('dl', { className: 'ep-result-fields' },
            view.fields.map(([label, value], index) => h('div', { className: 'ep-field', key: index },
              h('dt', null, label), h('dd', null, value)))),
          table && h('div', { className: 'ep-result-table', tabIndex: 0, role: 'region', 'aria-label': '记录预览' },
            h('table', null,
              h('thead', null, h('tr', null, table.columns.map((label, index) => h('th', { key: index, scope: 'col' }, label)))),
              h('tbody', null, table.rows.map((row, index) =>
                h('tr', { key: index }, row.map((cell, column) => h('td', { key: column }, cell))))))),
          table?.remaining > 0 && h('small', null, '另有 ' + table.remaining + ' 条结果'))
          : h('div', { className: 'ep-result-view', 'data-state': detail.status, 'data-kind': detail.kind },
            h('strong', { className: 'ep-result-title' }, detail.status === 'error' ? '错误详情' : '执行结果'),
            shortText ? h('p', null, prettyOutput(detail.output, detail.status)) : rawOutput()),
        (view || hasArgs) && h('details', { className: 'ep-result-raw' },
          h('summary', null, view ? '原始输出' : '命令参数'),
          view && h('div', null, rawOutput()),
          hasArgs && h('div', null,
            view && h('small', null, '命令参数'),
            h('pre', { className: 'ep-output' }, detail.args.join('\n')))))
    }

    function Capabilities({ resources }) {
      const [search, setSearch] = React.useState('')
      const query = search.trim().toLowerCase()
      const groups = new Map()
      for (const resource of resources) {
        const group = resource.group ?? '其他资源'
        const words = [group, resource.name, resource.label, resource.scope, ...(resource.actions ?? []), ...(resource.actionLabels ?? [])]
        if (query && !words.some(word => word?.toLowerCase().includes(query))) continue
        if (!groups.has(group)) groups.set(group, [])
        groups.get(group).push(resource)
      }
      return h('div', { className: 'ep-capabilities' },
        h('input', { type: 'search', value: search, placeholder: '搜索可操作项', 'aria-label': '搜索可操作项',
          onChange: event => setSearch(event.target.value) }),
        groups.size ? [...groups].map(([group, items]) =>
          h('details', { className: 'ep-capability-group', key: group, open: query ? true : undefined },
            h('summary', null, h(Icon, { name: 'chevron', size: 13 }), group,
              h('small', { className: 'ep-group-count', 'aria-hidden': true }, items.length)),
            h('ul', null, items.map(resource => h('li', { key: resource.name, className: 'ep-resource' },
              h('div', { className: 'ep-row' }, h('strong', null, resource.label ?? resource.name),
                resource.scope && h('small', { className: 'ep-meta' }, resource.scope)),
              resource.actions?.length > 0 && h('div', { className: 'ep-resource-actions' },
                (resource.actionLabels ?? resource.actions).map((label, index) =>
                  h('span', { key: index, 'data-action': resource.actions[index] }, label))))))))
          : h('p', { className: 'ep-empty ep-muted' }, '没有找到匹配的可操作项。'))
    }

    function OperationRow({ item }) {
      const [open, setOpen] = React.useState(false)
      const [detail, setDetail] = React.useState(null)
      const [error, setError] = React.useState('')
      React.useEffect(() => {
        if (!open) return
        const controller = new AbortController()
        setError('')
        void request('/operations/' + item.id, controller.signal).then(
          result => { if (!controller.signal.aborted) setDetail(result.operation) },
          error => { if (!controller.signal.aborted) setError(error.message) },
        )
        return () => controller.abort()
      }, [open, item.id, item.status])
      const date = new Date(item.time)
      const elapsed = item.durationMs === undefined ? null : (item.durationMs / 1000).toFixed(1) + ' 秒'
      const statusIcon = { running: 'history', success: 'check', error: 'error' }[item.status]
      return h('li', null, h('details', { className: 'ep-details', onToggle: event => setOpen(event.currentTarget.open) },
        h('summary', null,
          h(Icon, { name: 'chevron', size: 12, className: 'ep-chevron' }),
          h('span', { className: 'ep-op-icon', 'data-kind': item.kind },
            h(Icon, { name: item.kind ?? 'history', size: 14 })),
          h('span', { className: 'ep-op-content' },
            h('strong', null, item.label ?? item.command),
            h('small', { className: 'ep-meta' },
              [item.environment, Number.isFinite(date.getTime()) && clock.format(date), elapsed].filter(Boolean).join(' · '))),
          h('span', { className: 'ep-status', 'data-state': item.status },
            statusIcon && h(Icon, { name: statusIcon, size: 12 }), statusLabels[item.status])),
        open && h('div', { className: 'ep-detail-body' },
          error ? h('p', { role: 'alert' }, error)
            : !detail ? h('small', null, '正在读取详情…') : h(OperationResult, { detail }))))
    }

    function Panel() {
      const [state, setState] = React.useState(null)
      const [resources, setResources] = React.useState(null)
      const [busy, setBusy] = React.useState('')
      const [error, setError] = React.useState('')
      const [pollError, setPollError] = React.useState('')
      const [notice, setNotice] = React.useState('')
      const [form, setForm] = React.useState(undefined)
      const [challenge, setChallenge] = React.useState(null)
      const [confirmDelete, setConfirmDelete] = React.useState(null)
      const [environmentFocus, setEnvironmentFocus] = React.useState(null)
      const [historyOpen, setHistoryOpen] = React.useState(true)
      const historyId = React.useId()
      const [opFilter, setOpFilter] = React.useState({ kind: '', range: 'all' })
      const [opHistory, setOpHistory] = React.useState(null)
      const [opMeta, setOpMeta] = React.useState(null)
      React.useEffect(() => {
        if (!state || !historyOpen) return undefined
        if (!opFilter.kind && opFilter.range === 'all') {
          setOpHistory(null)
          setOpMeta(null)
          return undefined
        }
        const controller = new AbortController()
        const query = new URLSearchParams({ limit: '50' })
        if (opFilter.kind) query.set('kind', opFilter.kind)
        const from = rangeStart(opFilter.range)
        if (from !== undefined) query.set('from', String(from))
        void request('/operations?' + query.toString(), controller.signal).then(
          result => {
            if (controller.signal.aborted) return
            setOpHistory(result.operations ?? [])
            setOpMeta({ count: result.count, degraded: result.persistDegraded })
          },
          error => { if (!controller.signal.aborted) setOpMeta({ error: error.message }) },
        )
        return () => controller.abort()
      }, [state, historyOpen, opFilter.kind, opFilter.range])

      const [stripEdges, setStripEdges] = React.useState({ left: false, right: false })
      const strip = React.useRef(null)
      const stripId = React.useId()
      const challengeId = React.useRef(null)
      const lifetime = React.useRef(null)
      const active = React.useRef(false)
      const revision = React.useRef(0)

      async function refresh(signal, background = false) {
        const stamp = ++revision.current
        try {
          const next = await request('/state', signal)
          if (stamp === revision.current && !signal.aborted) {
            setState(next)
            setPollError('')
          }
        } catch (err) {
          if (!background) throw err
          if (stamp === revision.current && !signal.aborted) setPollError(err.message)
        }
      }

      React.useEffect(() => {
        const controller = new AbortController()
        lifetime.current = controller
        const poll = () => {
          if (active.current || document.hidden) return
          void refresh(controller.signal, true)
        }
        poll()
        const timer = setInterval(poll, 10_000)
        document.addEventListener('visibilitychange', poll)
        return () => {
          controller.abort()
          abandon(challengeId.current)
          clearInterval(timer)
          document.removeEventListener('visibilitychange', poll)
        }
      }, [])

      async function action(label, perform) {
        const signal = lifetime.current?.signal
        if (!signal || signal.aborted || active.current) return
        active.current = true
        revision.current++
        setBusy(label)
        setNotice('')
        setError('')
        try {
          const message = await perform(signal)
          if (!signal.aborted && message) setNotice(message)
        } catch (err) {
          if (!signal.aborted) setError(err.message)
        } finally {
          active.current = false
          if (!signal.aborted) setBusy('')
        }
      }

      const environments = state?.environments ?? []
      const operations = state?.operations ?? []
      const loginForm = form === undefined ? (state && !environments.length ? {} : null) : form
      const focusedEnvironment = environments.find(environment => environment.name === (environmentFocus ?? state?.currentEnvironment))
        ?? environments.find(environment => environment.name === state?.currentEnvironment) ?? environments[0]

      const updateStripEdges = React.useCallback(() => {
        const viewport = strip.current
        if (!viewport) return
        const left = viewport.scrollLeft > 2
        const right = viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth - 2
        setStripEdges(prev => prev.left === left && prev.right === right ? prev : { left, right })
      }, [])

      React.useEffect(() => {
        const viewport = strip.current
        if (!viewport) return
        const observer = new ResizeObserver(updateStripEdges)
        observer.observe(viewport)
        updateStripEdges()
        return () => observer.disconnect()
      }, [environments.length, updateStripEdges])

      React.useEffect(() => {
        const viewport = strip.current
        const card = viewport?.querySelector('[aria-pressed=true]')
        if (!card) return
        const bounds = viewport.getBoundingClientRect()
        const tile = card.getBoundingClientRect()
        if (tile.left < bounds.left || tile.right > bounds.right) {
          viewport.scrollTo({ left: card.parentElement.offsetLeft - 10 })
        }
      }, [focusedEnvironment?.name])

      function scrollStrip(direction) {
        const viewport = strip.current
        const [first, second] = viewport?.children ?? []
        if (!second) return
        const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
        viewport.scrollBy({ left: direction * (second.offsetLeft - first.offsetLeft), behavior })
      }

      function showLogin(environment) {
        setError('')
        setNotice('')
        setConfirmDelete(null)
        setForm({ environment: environment?.name, address: environment?.baseUrl })
      }

      function cancelLogin() {
        abandon(challengeId.current)
        challengeId.current = null
        setChallenge(null)
        setForm(null)
        setError('')
      }

      function submitLogin(event) {
        event.preventDefault()
        const element = event.currentTarget
        const data = Object.fromEntries(new FormData(element))
        if (element.elements.password) element.elements.password.value = ''
        if (element.elements.value) element.elements.value.value = ''
        const id = challengeId.current
        const path = id ? '/login/answer' : '/login'
        const body = id ? { id, value: data.value } : { ...data, environment: loginForm.environment }
        return action('正在连接 EADP…', async signal => {
          let result
          try {
            result = await request(path, signal, body)
          } catch (error) {
            if (!signal.aborted) {
              abandon(challengeId.current)
              challengeId.current = null
              setChallenge(null)
            }
            throw error
          }
          if (signal.aborted) {
            abandon(result.id)
            return
          }
          if (result.challenge) {
            challengeId.current = result.id
            setChallenge(result.challenge)
            return
          }
          challengeId.current = null
          setChallenge(null)
          setForm(null)
          setEnvironmentFocus(null)
          setResources(null)
          await refresh(signal)
          return '已连接，可以在聊天中操作 EADP。'
        })
      }

      function saveEnvironment(event) {
        const element = event.currentTarget.form
        const address = element.elements.address
        if (!address.reportValidity()) return
        element.elements.password.value = ''
        return action('正在保存环境…', async signal => {
          await request('/save', signal, { address: address.value })
          setForm(null)
          await refresh(signal)
          return '已保存环境。'
        })
      }

      function renderLogin() {
        const input = (label, name, props = {}) => h('label', null, label,
          h('input', { name, required: true, disabled: Boolean(busy), ...props }))
        const verification = challenge && h(React.Fragment, { key: challenge.mode },
          h('p', { className: 'ep-muted' }, challenge.message),
          challenge.image && h('img', { src: challenge.image, alt: '图形验证码' }),
          input(challenge.mode === 'tenant' ? '租户代码' : '验证码', 'value', {
            autoFocus: true, maxLength: 100, inputMode: challenge.mode === 'sms' ? 'numeric' : undefined,
          }))
        return h('form', { method: 'post', className: 'ep-login', onSubmit: submitLogin, autoComplete: 'off', key: loginForm.environment ?? 'new' },
          verification || h(React.Fragment, null,
            input('EADP 地址', 'address', { defaultValue: loginForm.address, maxLength: 350, placeholder: '输入域名或粘贴门户网址', inputMode: 'url' }),
            input('管理员账号', 'account', { maxLength: 100 }),
            input('密码', 'password', { type: 'password', maxLength: 200 }),
            input('失效日期', 'expiresOn', { type: 'date', min: dateIn(1), defaultValue: dateIn(7) })),
          h('div', { className: 'ep-actions' },
            h('button', { type: 'submit', className: 'ep-primary', disabled: Boolean(busy) },
              h(Icon, { name: challenge ? 'check' : 'login', size: 14 }), challenge ? '验证' : '登录并保存'),
            !challenge && !loginForm.environment && button('仅保存地址', saveEnvironment, false, { icon: 'save' }),
            button('取消', cancelLogin)))
      }

      function mutate(path, body, label, success) {
        return action(label, async signal => {
          await request(path, signal, body)
          if (!signal.aborted) setResources(null)
          await refresh(signal)
          return success
        })
      }
      function button(label, onClick, disabled = false, { icon, ...props } = {}) {
        return h('button', { type: 'button', disabled: Boolean(busy) || disabled, onClick, ...props },
          icon && h(Icon, { name: icon, size: 14 }), label)
      }
      function toggleResources() {
        if (resources !== null) return setResources(null)
        return action('正在读取资源…', async signal => {
          const result = await request('/resources', signal)
          if (!signal.aborted) setResources(result.resources)
        })
      }
      function environmentTile({ name, baseUrl, signedIn, expired, adminType }) {
        const current = name === state.currentEnvironment
        return h('li', { key: name }, h('button', {
          type: 'button', className: 'ep-env-tile', title: baseUrl, 'data-environment': name,
          'aria-current': current ? 'true' : undefined, 'aria-pressed': name === focusedEnvironment.name,
          disabled: Boolean(busy) || Boolean(loginForm),
          onClick: () => {
            setConfirmDelete(null)
            setEnvironmentFocus(name)
          },
        },
        h('span', { className: 'ep-env-tile-icon' }, h(Icon, { name: 'environment', size: 18 })),
        h('span', { className: 'ep-env-tile-text' },
          h('strong', { className: 'ep-env-name' }, name),
          h('span', { className: 'ep-env-badges' },
            h('span', { className: 'ep-status', 'data-state': signedIn ? 'success' : expired ? 'error' : undefined },
              signedIn ? '已登录' : expired ? '已失效' : '待登录'),
            adminType && h('span', { className: 'ep-admin', 'data-admin': adminType, title: adminLabel(adminType) },
              adminLabel(adminType))))))
      }

      function environmentDetails(environment) {
        const { name, baseUrl, tenantCode, expiresOn, signedIn, expired } = environment
        const selected = name === state.currentEnvironment
        const confirming = confirmDelete === name
        return h('div', { className: 'ep-env-detail' },
          h('small', { className: 'ep-meta', title: baseUrl },
            [baseUrl, tenantCode && '租户 ' + tenantCode, expiresOn && '失效日期 ' + expiresOn].filter(Boolean).join(' · ')),
          confirming
            ? h('div', { className: 'ep-actions' },
                button('确认删除', () => {
                  setConfirmDelete(null)
                  mutate('/delete', { environment: name }, '正在删除环境…', '已删除环境。')
                }, false, { icon: 'delete', className: 'ep-danger' }),
                button('取消删除', () => setConfirmDelete(null)))
            : h('div', { className: 'ep-actions' },
                !selected && button('选用', () => mutate('/select', { environment: name }, '正在切换环境…', '已切换当前环境。'), Boolean(loginForm), { icon: 'check', className: 'ep-primary' }),
                button(signedIn || expired ? '重新登录' : '登录', () => showLogin(environment), Boolean(loginForm), { icon: 'login' }),
                (signedIn || expired) && button('退出登录', () => mutate('/logout', { environment: name }, '正在退出登录…', '已退出登录。'), Boolean(loginForm), { icon: 'logout' }),
                button('删除', () => setConfirmDelete(name), Boolean(loginForm), { icon: 'delete' })))
      }

      const feedbackError = error || pollError
      return h('div', { className: 'dsh-eadp-panel' },
        h('style', null, css),
        h('header', { className: 'ep-row ep-header' },
          h('div', { className: 'ep-heading' }, h(BrandIcon, { size: 34 }),
            h('div', null, h('h2', null, title()), h('small', { className: 'ep-subtitle' }, subtitle))),
          focusedEnvironment && h('a', {
            className: 'ep-open-portal', href: focusedEnvironment.baseUrl + '/#/user/login', target: '_blank', rel: 'noreferrer',
            title: '在浏览器中打开 ' + focusedEnvironment.baseUrl + '/#/user/login',
            'aria-label': '在浏览器中打开 ' + focusedEnvironment.name + ' 的登录页',
          }, h(Icon, { name: 'portal', size: 15 }))),
        (busy || notice || !state && !feedbackError) && h('p', { className: 'ep-feedback', role: 'status' },
          h(Icon, { name: notice ? 'check' : 'history', size: 14 }), busy || notice || '正在读取环境…'),
        feedbackError && h('p', { className: 'ep-feedback', role: 'alert' }, h(Icon, { name: 'error', size: 14 }), feedbackError),
        h('section', { className: 'ep-card' },
          h('div', { className: 'ep-row ep-card-head' }, heading('environment', '环境列表'),
            h('div', { className: 'ep-strip-controls' },
              environments.length > 1 && [-1, 1].map(direction => {
                const edge = direction < 0 ? 'left' : 'right'
                const label = direction < 0 ? '向左滚动环境' : '向右滚动环境'
                return button(null, () => scrollStrip(direction), !stripEdges[edge], {
                  key: edge, icon: 'chevron', className: 'ep-scroll-button', 'data-direction': edge,
                  'aria-label': label, 'aria-controls': stripId, title: label,
                })
              }),
              !loginForm && button('新增环境', () => showLogin(), false, { icon: 'plus', className: 'ep-primary' }))),
          environments.length > 0 && h('ul', { id: stripId, className: 'ep-env-strip', ref: strip, onScroll: updateStripEdges },
            environments.map(environmentTile)),
          focusedEnvironment && !loginForm && environmentDetails(focusedEnvironment),
          state && !environments.length && !loginForm && h('p', { className: 'ep-empty ep-muted' }, '暂无环境。'),
          loginForm && renderLogin()),
        h('section', { className: 'ep-card' },
          h('h3', { className: 'ep-history-title' },
            h('button', { type: 'button', 'aria-expanded': historyOpen, 'aria-controls': historyId,
              onClick: () => setHistoryOpen(open => !open) },
              h('span', null, h(Icon, { name: 'history' }), '最近操作'),
              h(Icon, { name: 'chevron', size: 14, className: 'ep-chevron' }))),
          h('div', { id: historyId, hidden: !historyOpen },
            state && h('div', { className: 'ep-filter' },
              h('select', {
                value: opFilter.kind, 'aria-label': '按类型筛选操作',
                onChange: event => setOpFilter({ ...opFilter, kind: event.target.value }),
              }, opKinds.map(([value, label]) => h('option', { key: value, value }, label))),
              h('select', {
                value: opFilter.range, 'aria-label': '按时间筛选操作',
                onChange: event => setOpFilter({ ...opFilter, range: event.target.value }),
              }, opRanges.map(([value, label]) => h('option', { key: value, value }, label)))),
            opMeta?.error && h('p', { className: 'ep-feedback', role: 'alert' }, h(Icon, { name: 'error', size: 14 }), opMeta.error),
            state?.persistDegraded && h('p', { className: 'ep-empty ep-muted' }, '操作记录未能写入本机，重启后会丢失。'),
            (opHistory ?? operations).length
              ? h('ol', null, (opHistory ?? operations).map(item => h(OperationRow, { key: item.id, item })))
              : state && h('p', { className: 'ep-empty ep-muted' },
                  opHistory ? '没有符合条件的操作记录。' : '暂无操作记录。'))),
        h('section', { className: 'ep-card' },
          h('div', { className: 'ep-row ep-card-head' },
            h('div', { className: 'ep-capability-heading' }, heading('catalog', '可操作项'),
              h('a', { className: 'ep-doc-link', href: 'https://ead.changhong.com/sei-kit-web/#/sei-kit-web/doc',
                target: '_blank', rel: 'noopener noreferrer' }, '文档中心')),
            button(resources === null ? '查看能力' : '收起', toggleResources, false, {
              icon: resources === null ? 'read' : 'chevron', 'aria-expanded': resources !== null,
            })),
          resources !== null && (resources.length
            ? h(Capabilities, { resources })
            : h('p', { className: 'ep-empty ep-muted' }, '暂无已注册资源。'))))
    }

    function apply(ctx) {
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: tabId, kind: tabId, priority: 'extension', title,
        guide: [{ id: 'open', order: 50, title, icon: BrandIcon, description: () => subtitle }],
      }), 'EADP sidebar tab')
      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
        { name: 'sidebar.right.pane.tab', key: tabId }, Panel,
      )), 'EADP sidebar panel')
      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
        { name: 'sidebar.right.pane.tab.title', key: tabId }, brandLabel,
      )), 'EADP sidebar tab title')
    }
    // prettyOutput 是纯函数，随客户端模块一并导出，供 node --test 直接覆盖；宿主只读取 name/inject/apply。
    return { name: 'dsh-eadp-manager/client', inject: ['slots', 'sidebarRightTabs', 'sidebarRight'], apply, prettyOutput }
  },
})
