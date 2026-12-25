import Link from "next/link"
import { ArrowLeft, CircleAlert, PackageSearch } from "lucide-react"
import { PRODUCTS, type Product } from "@workspace/database/products"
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
import { ItemIcon } from "@/components/item-icon"
import { ItemExtendedDetails } from "@/components/item-extended-details"
import { VersionChangedAlert } from "@/components/item-list-navigation"
import { getItem, getReleases } from "@/lib/game-data"
import { itemListHref, parseItemId, parseItemList } from "@/lib/item-query"
import type { PageSearchParams } from "@/lib/product-query"

function labelValue(name: string | null, id: number | null) {
  return name !== null && id !== null
    ? `${name}（ID ${id}）`
    : (name ?? id ?? "未知")
}

export async function CatalogItemDetail({
  product,
  rawId,
  params,
}: {
  product: Product
  rawId: string
  params: PageSearchParams
}) {
  const id = parseItemId(rawId)
  const input = parseItemList({ ...params, product })
  const catalog = await getReleases()
  const release = catalog.releases.find((row) => row.product === product)
  const stale =
    input.valid &&
    release &&
    input.runId !== undefined &&
    input.runId !== String(release.runId)
  const result =
    id !== undefined && input.valid && release && !stale
      ? await getItem(id, release)
      : null
  const item = result?.status === "ready" ? result.item : undefined
  const backHref = input.valid
    ? itemListHref({
        ...input,
        runId: input.runId ?? (release ? String(release.runId) : undefined),
      })
    : itemListHref({ product })

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-12">
      <div>
        <Link
          href={backHref}
          className={buttonVariants({ variant: "outline" })}
          prefetch={false}
        >
          <ArrowLeft data-icon="inline-start" />
          返回物品列表
        </Link>
      </div>
      {!input.valid || id === undefined ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>
            {!input.valid && input.field === "product"
              ? "无效的游戏版本"
              : id === undefined
                ? "无效的物品 ID"
                : "搜索条件无效"}
          </AlertTitle>
          <AlertDescription>
            {!input.valid ? input.reason : "物品 ID 必须是有效的正整数。"}
          </AlertDescription>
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
      ) : !item ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <PackageSearch />
            </EmptyMedia>
            <EmptyTitle>未找到物品</EmptyTitle>
            <EmptyDescription>
              当前游戏版本中没有物品 ID {id}。
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <div>
              <Badge data-product={result.release.product} variant="outline">
                {PRODUCTS[result.release.product]} · {result.release.version} ·{" "}
                {result.release.locale}
              </Badge>
            </div>
            <div className="flex min-w-0 items-start gap-4">
              <ItemIcon
                version={result.release.version}
                fileDataId={item.iconFileDataId}
                name={item.name ?? `物品 #${item.id}`}
              />
              <div className="flex min-w-0 flex-col gap-2">
                <h1 className="text-3xl font-semibold tracking-tight break-words">
                  {item.name ?? `物品 #${item.id}`}
                </h1>
                <p className="text-muted-foreground">ID {item.id}</p>
              </div>
            </div>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>物品属性</CardTitle>
              <CardDescription>
                当前已发布游戏数据中的原始字段及可用名称
              </CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  ["物品 ID", item.id],
                  ["品质 ID", labelValue(item.qualityName, item.qualityId)],
                  ["基础物品等级", item.baseItemLevel],
                  ["类别 ID", labelValue(item.className, item.classId)],
                  ["子类别 ID", labelValue(item.subclassName, item.subclassId)],
                  ["装备栏位 ID", item.inventoryType],
                ].map(([label, value]) => (
                  <div key={label} className="flex min-w-0 flex-col gap-1">
                    <dt className="text-sm text-muted-foreground">{label}</dt>
                    <dd className="font-medium break-words tabular-nums">
                      {value ?? "未知"}
                    </dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>
          <ItemExtendedDetails details={item.details} />
        </>
      )}
    </div>
  )
}
