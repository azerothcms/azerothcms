import Link from "next/link"
import {
  ArrowRight,
  CircleAlert,
  Database,
  Layers,
  PackageSearch,
} from "lucide-react"
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@workspace/ui/components/alert"
import { Badge } from "@workspace/ui/components/badge"
import { buttonVariants } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { ItemSearch } from "@/components/item-search"
import { getRelease } from "@/lib/game-data"

export const dynamic = "force-dynamic"

export default async function Page() {
  const result = await getRelease()
  const release = result.status === "ready" ? result.release : null
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-12 px-4 py-12 sm:px-6 sm:py-20">
      <section className="mx-auto flex w-full max-w-2xl flex-col gap-6 text-center">
        <div className="flex justify-center">
          <Badge variant="secondary">
            {release ? `正式服 · ${release.version}` : "正式服 · 等待发布"}
          </Badge>
        </div>
        <div className="flex flex-col gap-3">
          <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
            探索艾泽拉斯的游戏数据
          </h1>
          <p className="text-base text-pretty text-muted-foreground sm:text-lg">
            查找魔兽世界物品，了解游戏版本与数据来源。一切查询都基于已发布的真实游戏数据。
          </p>
        </div>
        <ItemSearch />
        <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-muted-foreground">
          <span>快捷查询</span>
          {[25, 35, 36].map((id) => (
            <Link
              key={id}
              href={`/items?q=${id}`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              #{id}
            </Link>
          ))}
        </div>
      </section>
      {release ? (
        <section
          aria-labelledby="catalog-title"
          className="flex flex-col gap-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="catalog-title" className="text-xl font-semibold">
              数据目录
            </h2>
            <span className="text-sm text-muted-foreground">
              当前批次 #{release.runId}
            </span>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <PackageSearch aria-hidden /> 物品数据库
                </CardTitle>
                <CardDescription>已经关联并发布的物品</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-semibold tabular-nums">
                  {release.matchedRows.toLocaleString("zh-CN")}
                </p>
              </CardContent>
              <CardFooter>
                <Link
                  href="/items"
                  className={buttonVariants({ variant: "ghost" })}
                >
                  浏览物品 <ArrowRight data-icon="inline-end" />
                </Link>
              </CardFooter>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Layers aria-hidden /> 游戏版本
                </CardTitle>
                <CardDescription>当前公开数据的版本</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold break-all tabular-nums">
                  {release.version}
                </p>
              </CardContent>
              <CardFooter>
                <Badge variant="outline">正式服 · wow</Badge>
              </CardFooter>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Database aria-hidden /> 数据来源
                </CardTitle>
                <CardDescription>Wago.Tools · DB2 游戏目录</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold">
                  {release.locale === "zhCN" ? "简体中文" : release.locale}
                </p>
              </CardContent>
              <CardFooter>
                <Badge variant="outline">已发布批次 #{release.runId}</Badge>
              </CardFooter>
            </Card>
          </div>
        </section>
      ) : (
        <Alert>
          <CircleAlert />
          <AlertTitle>
            {result.status === "not-ready"
              ? "暂无已发布的物品数据"
              : "暂时无法连接游戏数据库"}
          </AlertTitle>
          <AlertDescription>
            数据恢复发布或数据库可用后，首页将自动显示最新公开批次。
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}
