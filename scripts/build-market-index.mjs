#!/usr/bin/env node
/**
 * 生成 DSH 插件市场索引（format 1），把包内 icon.svg 内联成 data URI，
 * 让「发现」页的市场卡片、详情页头部都能直接显示 EADP logo。
 *
 * 用法：
 *   node scripts/build-market-index.mjs [--registry <url>] [--out <file>]
 *
 * 说明：市场索引只描述「去哪里装」；本插件要能真正安装，必须先把
 * 两种来源二选一：
 *   npm 源：node scripts/build-market-index.mjs [--registry <url>]
 *   git 源：node scripts/build-market-index.mjs --git-url https://github.com/<owner>/<repo> --commit <40位sha>
 * git 源的 commit 必须是完整 40 位小写 SHA，市场安装时会拼成 git+<url>.git#<sha>。
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const svg = readFileSync(resolve(root, pkg.icon ?? 'icon.svg'))
const registry = flag('registry', 'https://registry.npmmirror.com')
const gitUrl = flag('git-url', null)
const gitCommit = flag('commit', null)
const gitPath = flag('path', '')
const out = resolve(root, flag('out', 'market/index.json'))
const version = flag('version', pkg.version)
const publishTimestamp = Number(flag('publish-time', Math.floor(Date.now() / 1000)))

const icon = `data:image/svg+xml;base64,${svg.toString('base64')}`
if (Buffer.from(icon.split(',')[1], 'base64').byteLength > 32 * 1024) {
  throw new Error('icon 超过市场索引 32 KiB 上限')
}

const index = {
  format: 1,
  title: { en: 'EADP plugin index', zh: 'EADP 插件索引' },
  plugins: [
    {
      name: pkg.name,
      title: { en: pkg.name, zh: pkg.name },
      description: {
        en: pkg.description,
        zh: pkg.description,
      },
      icon,
      versions: [
        {
          version,
          publishTimestamp,
          source: gitUrl === null
            ? { type: 'npm', registry }
            : {
                type: 'git',
                url: gitUrl.replace(/\.git$/, ''),
                commit: gitCommit,
                ...(gitPath === '' ? {} : { path: gitPath }),
              },
          engines: { dsh: pkg.dsh?.engines?.dsh },
        },
      ],
    },
  ],
}

mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, `${JSON.stringify(index, null, 2)}\n`)
console.log(`写入 ${out}（icon ${svg.length} B → ${icon.length} B base64，${gitUrl === null ? 'npm ' + registry : 'git ' + gitUrl + '@' + gitCommit}）`)
