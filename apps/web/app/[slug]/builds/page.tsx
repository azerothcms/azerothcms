import Link from "next/link"
import { notFound } from "next/navigation"
import { PRODUCTS } from "@workspace/database/products"
import { buttonVariants } from "@workspace/ui/components/button"
import { Badge } from "@workspace/ui/components/badge"
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@workspace/ui/components/card"
import {
  Alert,
  AlertTitle,
  AlertDescription,
} from "@workspace/ui/components/alert"
import { getBuilds, getReleases } from "@/lib/game-data"
import {
  productFromSlug,
  productHref,
  buildDirectoryHref,
  type PageSearchParams,
} from "@/lib/product-query"
import { parseSearchQuery } from "@/lib/search-query"
import { parseItemId } from "@/lib/item-query"

export const dynamic = "force-dynamic"
export const metadata = { title: "已发布 Build 目录" }
const PAGE_SIZE = 20

export default async function BuildDirectory({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<PageSearchParams>
}) {
  const product = productFromSlug((await params).slug)
  if (!product) notFound()
  const values = await searchParams
  const page = values.page === undefined ? 1 : parseItemId(values.page)
  const search = parseSearchQuery(values.q)
  const target = values.target === "items" ? "/items" : "/"
  if (
    !page ||
    page > 10000 ||
    !search.valid ||
    (values.target !== undefined && values.target !== "items") ||
    values.product !== undefined ||
    values.build !== undefined
  )
    return (
      <div className="mx-auto max-w-6xl px-4 py-8">
        <Alert variant="destructive">
          <AlertTitle>Build 目录参数无效</AlertTitle>
          <AlertDescription>请重新打开目录。</AlertDescription>
        </Alert>
      </div>
    )
  const [catalog, current] = await Promise.all([
    getBuilds(product),
    getReleases(),
  ])
  const active = current.releases.find((row) => row.product === product)
  const rows = catalog.releases.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-3xl font-semibold tracking-tight">
        {PRODUCTS[product]} 已发布 Build 目录
      </h1>
      <Link
        href={productHref(target, product, search.query)}
        className={buttonVariants({
          variant: "outline",
          className: "self-start",
        })}
      >
        返回当前发布
      </Link>
      {catalog.status === "unavailable" ? (
        <Alert>
          <AlertTitle>Build 目录暂时不可用</AlertTitle>
          <AlertDescription>请稍后重试。</AlertDescription>
        </Alert>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            已正式发布 {catalog.releases.length} 个
            Build；仅展示已验收的真实数据，未发布批次不在目录中。
          </p>
          {rows.length === 0 ? (
            <Alert>
              <AlertTitle>本页暂无已发布 Build</AlertTitle>
            </Alert>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {rows.map((row) => (
                <Card key={row.version}>
                  <CardHeader>
                    <CardTitle>
                      <Link
                        prefetch={false}
                        href={productHref(
                          target,
                          product,
                          search.query,
                          row.version
                        )}
                        className="break-all underline-offset-4 hover:underline"
                      >
                        {row.version}
                      </Link>
                    </CardTitle>
                    <CardDescription>
                      发布批次 #{row.runId} ·{" "}
                      {row.matchedRows.toLocaleString("zh-CN")} 条物品
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {row.runId === active?.runId ? (
                      <Badge variant="secondary">当前发布</Badge>
                    ) : (
                      <Badge variant="outline">
                        {current.status === "ready"
                          ? "历史发布"
                          : "已发布（当前状态未知）"}
                      </Badge>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          <nav
            aria-label="Build 目录分页"
            className="flex items-center justify-center gap-3"
          >
            {page > 1 && (
              <Link
                className={buttonVariants({ variant: "outline" })}
                href={buildDirectoryHref(
                  product,
                  target,
                  search.query,
                  page - 1
                )}
              >
                上一页
              </Link>
            )}
            <span>第 {page} 页</span>
            {page * PAGE_SIZE < catalog.releases.length && (
              <Link
                className={buttonVariants({ variant: "outline" })}
                href={buildDirectoryHref(
                  product,
                  target,
                  search.query,
                  page + 1
                )}
              >
                下一页
              </Link>
            )}
          </nav>
        </>
      )}
    </div>
  )
}
