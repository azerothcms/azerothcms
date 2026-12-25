<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## 开发文档

在 `apps/docs` 中使用 `.mdx` 编写开发文档正文。首页为 `apps/docs/app/page.mdx`，布局和共享组件使用 TSX。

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
