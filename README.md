# AzerothCMS

AzerothCMS 是面向魔兽世界**无限服（wowf）**的简体中文游戏数据库。项目当前只维护无限服，提供物品 ID / 名称检索、品质与分类筛选、分页、真实图标、详情及历史 Build 目录。所有物品查询绑定实际正式发布的 Build 和批次，不从其他游戏版本补齐缺失字段。

主站： [db.lei.cool](https://db.lei.cool) · 开发手册： [docs.lei.cool](https://docs.lei.cool)。开发分支中的新功能须通过验收及发布流程后才在线上生效。

## 技术栈与启动

使用 pnpm Workspace、Turborepo、Next.js App Router、React、TypeScript、Tailwind CSS、shadcn/ui、Drizzle ORM 与 MySQL 8.4。主站与开发文档站独立构建，数据同步程序由 Node.js 执行。部署采用 Debian 原生 systemd 与 Caddy，不依赖 Docker。

在仓库根目录运行 `pnpm install --frozen-lockfile`，然后使用 `pnpm dev` 同时启动主站和开发文档。主站需要已初始化的本地 MySQL 数据库和合法连接配置，文档站可独立运行，无需数据库。

| 应用     | 单独启动                 | 本地地址              |
| -------- | ------------------------ | --------------------- |
| 主站     | `pnpm --filter web dev`  | http://localhost:3000 |
| 开发文档 | `pnpm --filter docs dev` | http://localhost:3001 |

开发文档统一使用 MDX，入口为 `apps/docs/app/page.mdx`。运行 `pnpm --filter docs build` 可以单独构建文档站。

## 无限服当前与历史版本

- 网站根路径 `/` 跳转 `/forever`；当前物品目录 `/forever/items`，物品详情示例 `/forever/items/25`。
- 已正式发布的 Build 目录为 `/forever/builds`。
- 固定 Build 的规范路径使用完整四段版本，如 `/forever/1.60.1.71619/items/25`。短版本路径（如 `/forever/71542/items/25`）只有该短号唯一对应一个已发布 Build 时才临时跳转至规范路径，否则明确拒绝或提示未发布。
- API 示例：`/api/items?q=25`、`/api/items/25?build=1.60.1.71619`。缺省 product 为 wowf，可显式指定 wowf；其他产品参数不再支持。固定 Build 不存在或尚未发布时，不回退至当前版本，也不能通过猜测 runId 读取暂存数据。
- 详细属性与标签按真实 Build 保存；区分缺失、零值和异常值，未验证的伤害、DPS 与物品获取方式不做猜测。图标按当前详情的真实精确 Build 和 FileDataID 请求。

历史 Build 采用完整快照、分批导入。来源元数据候选数量不等于已验证或已发布的数量。详见[历史 Build 数据目录](apps/docs/app/builds/page.mdx)。

## 数据库与同步

先阅读[数据库模型](apps/docs/app/database/page.mdx)与[同步文档](apps/docs/app/sync/page.mdx)，在开发环境初始化数据库并配置连接。所有命令默认操作无限服简体中文数据。

```bash
pnpm --filter @workspace/database run migrate
pnpm --filter @workspace/sync start latest
pnpm --filter @workspace/sync start status
pnpm --filter @workspace/sync start history list
pnpm --filter @workspace/sync start history import --limit 1 --min-free-gib 3
```

指定候选历史版本时使用 `history import 1.60.1.71542 --min-free-gib 3`；不与 `--limit` 同用。历史同步须完成实际来源校验、物品、详情与字典后才正式进入目录，不主动切换当前发布指针。达到空间水位、网络限制或数据不完整时暂停或失败并保留记录，不伪造数据，也不删除已发布历史。当前发布切换与回退须核对目标批次和预期指针。

项目已停止其他产品的同步和公共访问。清理已有旧产品数据属于独立的数据维护操作，必须先备份并验证可恢复性；生产环境需要明确审批，禁止将清理命令混入普通构建、发布或同步。参阅[发布与恢复](apps/docs/app/operations/page.mdx)。

## 开发手册

- [本地环境](apps/docs/app/setup/page.mdx) · [架构与边界](apps/docs/app/architecture/page.mdx)
- [MySQL 模型](apps/docs/app/database/page.mdx) · [Wago 同步](apps/docs/app/sync/page.mdx) · [历史 Build](apps/docs/app/builds/page.mdx) · [物品接口](apps/docs/app/api/page.mdx)
- [页面与组件](apps/docs/app/frontend/page.mdx) · [协作与提交](apps/docs/app/contributing/page.mdx)
- [测试与验收](apps/docs/app/testing/page.mdx) · [发布与恢复](apps/docs/app/operations/page.mdx)

## 共享 UI

所有界面遵循 [shadcn/ui 开发规范](apps/docs/app/frontend/page.mdx)。优先复用已有共享组件与官方 Blocks，添加前先预览文件差异。已有按钮直接从共享包导入。

```tsx
import { Button } from "@workspace/ui/components/button"
```

## 数据来源与使用边界

- 游戏数据来自 [Wago.Tools](https://wago.tools/) 的版本目录、DB2 CSV 导出和 CASC 接口；字段和布局参考 [WoWDBDefs](https://github.com/wowdev/WoWDBDefs)。
- 按同一产品、精确 Build、语言与原始 ID 校验数据，遵守上游访问限制。导入临时文件、数据库内容、数据库凭据与真实图标资源不提交仓库。
- 图标由浏览器按需直接读取精确版本资源，不代理、批量镜像或重新分发，也不以公开可访问推定版权授权。游戏名称、素材与相关知识产权归各自权利人所有。本项目不代表或隶属于暴雪娱乐。
- 使用、再分发及生产公开应遵循上游实际使用条款和相关权利许可；缺乏明确许可的资源不做再分发。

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
