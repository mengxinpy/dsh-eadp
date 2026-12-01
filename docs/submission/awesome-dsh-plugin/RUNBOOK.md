# 提交 awesome-dsh-plugin（定时任务用）

目标仓库：https://github.com/awesome-dsh-plugin/awesome-dsh-plugin
贡献指南：https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md

## 步骤

```bash
set -e
WORK=$(mktemp -d /tmp/awesome-submit.XXXX)
cd "$WORK"
gh repo clone awesome-dsh-plugin/awesome-dsh-plugin repo -- --depth 1
cd repo
git checkout -b add-mengxinpy-dsh-eadp
cp /Users/kustai/IdeaProjects/dsh-eadp-cli/docs/submission/awesome-dsh-plugin/mengxinpy__dsh-eadp.yml \
   data/plugins/mengxinpy__dsh-eadp.yml
# 本地自检（等同 CI 的条目校验）
npm ci --silent && node scripts/generate-readme.mjs
git add data/plugins/mengxinpy__dsh-eadp.yml README.md README.zh.md
git commit -m "Add mengxinpy/dsh-eadp"
git push -u origin add-mengxinpy-dsh-eadp
```

如果账号对上游没有写权限（正常情况），改用 fork 流程：

```bash
gh repo fork awesome-dsh-plugin/awesome-dsh-plugin --clone=true --remote=true
# 在 fork 里建分支提交，然后：
gh pr create --repo awesome-dsh-plugin/awesome-dsh-plugin \
  --head mengxinpy:add-mengxinpy-dsh-eadp \
  --title "Add mengxinpy/dsh-eadp" \
  --body-file /Users/kustai/IdeaProjects/dsh-eadp-cli/docs/submission/awesome-dsh-plugin/PR.md
```

## PR 标题与正文

见同目录 `PR.md`。

## 前置条件（提交前逐条确认）

- [ ] 仓库 `mengxinpy/dsh-eadp` 创建满 1 天（CI 硬性检查）
- [ ] 仓库 topic 含 `dsh-plugin`
- [ ] `assets/icon-180.png` 已在 main 上，且 raw URL 可访问（png，非矢量）
- [ ] `package.json` 的 `dsh.bundle` / `cordis.patch.yml` 在仓库根
- [ ] 描述与代码一致：侧栏、管理员登录、资源查询/写入、操作记录
