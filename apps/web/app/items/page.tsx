import type { Metadata } from "next"
import { CircleAlert, PackageSearch } from "lucide-react"
import { PRODUCTS } from "@workspace/database/products"
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@workspace/ui/components/alert"
import { Badge } from "@workspace/ui/components/badge"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@workspace/ui/components/empty"
import { ItemSearch } from "@/components/item-search"
import { ProductNavigation } from "@/components/product-navigation"
import { getReleases, searchItems } from "@/lib/game-data"
import { parseProduct } from "@/lib/product-query"
import { parseSearchQuery } from "@/lib/search-query"

export const metadata: Metadata = { title: "物品搜索" }
export const dynamic = "force-dynamic"

export default async function ItemsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[]; product?: string | string[] }>
}) {
  const params = await searchParams
  const input = parseSearchQuery(params.q)
  const selected = parseProduct(params.product)
  const product = selected.valid ? selected.product : undefined
  const catalog = await getReleases()
  const release = catalog.releases.find((row) => row.product === product)
  const result =
    release && input.valid ? await searchItems(input.query, release) : null
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-12">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">物品数据库</h1>
        <p className="text-muted-foreground">
          按名称前缀或物品 ID 查找当前版本的游戏数据。
        </p>
      </div>
      <div className="flex justify-start">
        <ProductNavigation
          releases={catalog.releases}
          product={product}
          path="/items"
          query={input.valid ? input.query : undefined}
        />
      </div>
      {product && (
        <div className="w-full max-w-2xl">
          <ItemSearch
            product={product}
            query={input.valid ? input.query : ""}
          />
        </div>
      )}
      {!selected.valid ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>无效的游戏版本</AlertTitle>
          <AlertDescription>请选择已发布的游戏版本。</AlertDescription>
        </Alert>
      ) : !input.valid ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>搜索参数无效</AlertTitle>
          <AlertDescription>{input.reason}</AlertDescription>
        </Alert>
      ) : result?.status !== "ready" ? (
        <Alert>
          <CircleAlert />
          <AlertTitle>
            {!release && catalog.status === "ready"
              ? "暂无已发布的物品数据"
              : "数据暂时不可用"}
          </AlertTitle>
          <AlertDescription>
            {PRODUCTS[selected.product]}，请稍后重试。
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge data-product={result.release.product} variant="outline">
              {PRODUCTS[result.release.product]} · {result.release.version} ·{" "}
              {result.release.locale}
            </Badge>
            <p className="text-sm text-muted-foreground">
              显示 {result.items.length} 条
              {result.hasMore ? "（还有更多匹配项）" : ""}
            </p>
          </div>
          {!result.items.length ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <PackageSearch />
                </EmptyMedia>
                <EmptyTitle>没有找到匹配的物品</EmptyTitle>
                <EmptyDescription>请输入名称前缀或物品 ID。</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {result.items.map((item) => (
                <Card key={item.id} size="sm">
                  <CardHeader>
                    <CardTitle>{item.name ?? `物品 #${item.id}`}</CardTitle>
                    <CardDescription>ID {item.id}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-wrap gap-2">
                    <Badge variant="secondary">
                      等级 {item.baseItemLevel ?? "未知"}
                    </Badge>
                    <Badge variant="outline">
                      品质 {item.qualityId ?? "未知"}
                    </Badge>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
