# AzerothCMS

在仓库根目录运行 `pnpm install`，然后使用 `pnpm dev` 同时启动主站和开发文档。

| 应用 | 单独启动 | 本地地址 |
| --- | --- | --- |
| 主站 | `pnpm --filter web dev` | http://localhost:3000 |
| 开发文档 | `pnpm --filter docs dev` | http://localhost:3001 |

开发文档统一使用 MDX，入口为 `apps/docs/app/page.mdx`。运行 `pnpm --filter docs build` 可以单独构建文档站。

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

## 开发手册

- [本地环境](apps/docs/app/setup/page.mdx) · [架构与边界](apps/docs/app/architecture/page.mdx)
- [MySQL 模型](apps/docs/app/database/page.mdx) · [Wago 同步](apps/docs/app/sync/page.mdx) · [物品接口](apps/docs/app/api/page.mdx)
- [页面与组件](apps/docs/app/frontend/page.mdx) · [协作与提交](apps/docs/app/contributing/page.mdx)
- [测试与验收](apps/docs/app/testing/page.mdx) · [发布与恢复](apps/docs/app/operations/page.mdx)

主站已提供中文首页、主题切换、正式服/经典进度服/经典旧世/无限服/时光服/燃烧远征周年服切换及独立发布批次的物品 ID / 名称前缀搜索。`@workspace/database` 已提供 MySQL 迁移、连接检查和查询测试，参阅[初始化说明](apps/docs/app/database/page.mdx)。[Wago 同步程序](apps/docs/app/sync/page.mdx)已支持导入、发布和回退。完整列表筛选、分页、物品详情及 HTTP API 已实现和验收；图标和更多游戏数据类型待扩展。开发文档站可独立运行，无需数据库。

## 共享 UI

所有界面遵循 [shadcn/ui 开发规范](apps/docs/app/frontend/page.mdx)。优先复用共享组件与官方 Blocks，添加前先预览文件差异。已有按钮直接从共享包导入。

```tsx
import { Button } from "@workspace/ui/components/button"
```

## v0.6 分类与品质字典

四版本共 584 条真实分类、子类和品质标签，按发布批次隔离，原有 309,367 条物品保持不变。列表、详情及筛选使用当前版本实际名称，无法映射时保留原始 ID。生产数据库需单独迁移与同步标签，详见[同步文档](apps/docs/app/sync/page.mdx)。

## v0.7 物品详细属性

已为四版本 309,367 条物品补充等级需求、堆叠、携带上限、原始买卖价格、攻击间隔、耐久与说明；字段按真实版本数据保存，缺失保留未知。详情 API 向后兼容，列表不加载说明。

## v0.8.0 六正式产品

新增泰坦重铸「时光服」与燃烧远征周年服，纠正 wowf 显示名为无限服，旧产品代码和数据保留。真实发布385,494条物品和详情、860条标签。主页页脚从根 package.json 读取当前项目发布版本。

## v0.10.0 装备详情信息

新增六版本168条真实装备槽位及24条绑定标签、四版本直接原始伤害；重组双栏物品详情与金银铜价格显示。未证伤害、绑定或掉落来源不作猜测，保留原值并区分缺失、零值与异常。
