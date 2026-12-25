import type { Metadata } from "next"
import Link from "next/link"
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
import { ItemFilters } from "@/components/item-filters"
import {
  ItemPagination,
  VersionChangedAlert,
} from "@/components/item-list-navigation"
import { ItemSearch } from "@/components/item-search"
import { ProductNavigation } from "@/components/product-navigation"
import { getItemLabelOptions, getReleases, searchItems } from "@/lib/game-data"
import { itemDetailHref, parseItemList } from "@/lib/item-query"
import { parseProduct } from "@/lib/product-query"
import { parseSearchQuery } from "@/lib/search-query"

export const metadata: Metadata = { title: "物品搜索" }
export const dynamic = "force-dynamic"

export default async function ItemsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = await searchParams
  const input = parseItemList(params)
  const selected = parseProduct(params.product)
  const search = parseSearchQuery(params.q)
  const product = selected.valid ? selected.product : undefined
  const query = search.valid ? search.query : ""
  const catalog = await getReleases()
  const release = catalog.releases.find((row) => row.product === product)
  const stale =
    input.valid &&
    release &&
    input.runId !== undefined &&
    input.runId !== String(release.runId)
  const result =
    release && input.valid && !stale
      ? await searchItems(input.query, release, {
          page: input.page,
          pageSize: input.pageSize,
          quality: input.quality,
          classId: input.classId,
        })
      : null

  const labels =
    release && !stale
      ? await getItemLabelOptions(release)
      : { classes: [], qualities: [] }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-12">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">物品数据库</h1>
        <p className="text-muted-foreground">
          按名称前缀、物品 ID、品质 ID 或类别 ID 查找当前版本的游戏数据。
        </p>
      </div>
      <div className="flex justify-start">
        <ProductNavigation
          releases={catalog.releases}
          catalogStatus={catalog.status}
          product={product}
          path="/items"
          query={query}
        />
      </div>
      {product && (
        <div className="flex w-full max-w-2xl flex-col gap-4">
          <ItemSearch
            key={product + ":" + query}
            product={product}
            query={query}
            quality={input.valid ? input.quality : undefined}
            classId={input.valid ? input.classId : undefined}
            pageSize={input.valid ? input.pageSize : undefined}
            invalid={!input.valid && input.field === "q"}
          />
          <ItemFilters
            key={JSON.stringify(
              input.valid
                ? [
                    product,
                    input.query,
                    input.quality,
                    input.classId,
                    input.pageSize,
                  ]
                : [product]
            )}
            product={product}
            query={query}
            quality={input.valid ? input.quality : undefined}
            classId={input.valid ? input.classId : undefined}
            pageSize={input.valid ? input.pageSize : 20}
            qualityOptions={labels.qualities}
            classOptions={labels.classes}
            invalidField={!input.valid ? input.field : undefined}
          />
        </div>
      )}
      {!input.valid ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>
            {input.field === "product" ? "无效的游戏版本" : "搜索条件无效"}
          </AlertTitle>
          <AlertDescription>{input.reason}</AlertDescription>
        </Alert>
      ) : stale ? (
        <VersionChangedAlert input={input} />
      ) : result?.status !== "ready" ? (
        <Alert>
          <CircleAlert />
          <AlertTitle>
            {!release && catalog.status === "ready"
              ? "暂无已发布的物品数据"
              : "数据暂时不可用"}
          </AlertTitle>
          <AlertDescription>
            {PRODUCTS[input.product]}，请稍后重试。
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
                <EmptyDescription>
                  请修改搜索条件或返回上一页。
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {result.items.map((item) => (
                <Card key={item.id} size="sm">
                  <CardHeader>
                    <CardTitle>
                      <Link
                        href={itemDetailHref(item.id, {
                          ...input,
                          runId: String(result.release.runId),
                        })}
                        className="underline-offset-4 hover:underline"
                        prefetch={false}
                      >
                        {item.name ?? `物品 #${item.id}`}
                      </Link>
                    </CardTitle>
                    <CardDescription>ID {item.id}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-wrap gap-2">
                    <Badge variant="secondary">
                      等级 {item.baseItemLevel ?? "未知"}
                    </Badge>
                    <Badge
                      variant="outline"
                      className="h-auto min-h-5 max-w-full break-words whitespace-normal"
                    >
                      品质 {item.qualityName ?? item.qualityId ?? "未知"}
                    </Badge>
                    <Badge
                      variant="outline"
                      className="h-auto min-h-5 max-w-full break-words whitespace-normal"
                    >
                      类别 {item.className ?? item.classId ?? "未知"}
                    </Badge>
                    <Badge
                      variant="outline"
                      className="h-auto min-h-5 max-w-full break-words whitespace-normal"
                    >
                      子类别 {item.subclassName ?? item.subclassId ?? "未知"}
                    </Badge>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          <ItemPagination
            input={input}
            runId={String(result.release.runId)}
            hasMore={result.hasMore}
          />
        </>
      )}
    </div>
  )
}
