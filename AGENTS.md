<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## shadcn/ui 开发规范

适用于主站、文档站与共享 UI。修改界面前阅读 `apps/docs/app/frontend/page.mdx`，核对 `apps/web/components.json`、`packages/ui/components.json` 和当前已安装组件。

1. 必须优先复用 `@workspace/ui`。缺少控件先查 shadcn/ui 官方 Components，页面或完整功能区先查官方 Blocks。优先使用匹配的 Block 或组合现有组件，禁止重复手写已有控件。
2. 从仓库根目录以 `-c apps/web` 预览主站安装，先执行 `add ... --dry-run`，再检查差异、依赖和目标路径。保护已有定制和路由，禁止盲目覆盖。共享组件放在 `packages/ui`，业务组合留在使用它的应用。
3. 遵守 Base UI、base-nova、Lucide 和语义化主题变量的项目配置。按官方组件结构与可访问性要求使用 API，优先使用已有 variant、size 和组合方式。
4. 仅当官方组件、Blocks 及其组合均无法满足需求时，才可补充最小自定义实现。评审时说明查过的候选、缺口及验证结果。

## 开发文档

在 `apps/docs` 中使用 `.mdx` 编写开发文档正文。首页为 `apps/docs/app/page.mdx`，布局和共享组件使用 TSX。

## 阶段交付

每完成一个开发阶段，更新对应 MDX 文档并运行相关检查。按下方规范单独提交该阶段，推送至 `origin/main`，核对远程提交和文件内容后再报告完成。只包含该阶段相关文件，排除本地凭据和生成物。若远程有新提交，先核对差异，不强制推送。若推送失败，明确说明原因和未同步的内容。

## 提交规范

使用 Angular 风格的英文标题，格式为 `type(scope): emoji description`。范围可省略。
类型和范围使用小写英文，英文冒号后空一格，放一个表情符号，再空一格写英文祈使句，首词小写，末尾不加句号。
标题后空一行，先写中文正文，再空一行写含义对应的英文正文。两段都应说明改动及原因。

常用搭配包括 `feat ✨`、`fix 🐛`、`docs 📝`、`refactor ♻️`、`perf ⚡️`、`test ✅`、`build 📦` 和 `ci 👷`。

```text
docs(docs): 📝 document the commit message format

明确表情符号的位置，并用双语示例说明正文格式，方便贡献者统一提交记录。

Clarify emoji placement and show a bilingual body so contributors can follow the same format.
```
