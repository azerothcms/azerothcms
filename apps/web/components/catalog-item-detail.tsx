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
import { Separator } from "@workspace/ui/components/separator"
import { cn } from "@workspace/ui/lib/utils"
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
import { ItemHistory } from "@/components/item-history"
import { ItemIcon } from "@/components/item-icon"
import {
  ItemExtendedDetails,
  ItemTradeDetails,
} from "@/components/item-extended-details"
import { VersionChangedAlert } from "@/components/item-list-navigation"
import { getItem, getCatalog, getBuilds } from "@/lib/game-data"
import { itemListHref, parseItemId, parseItemList } from "@/lib/item-query"
import {
  labelValue,
  qualityTextClass,
  rawNumber,
} from "@/lib/item-presentation"
import type { PageSearchParams } from "@/lib/product-query"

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
  const catalog = await getCatalog(product)
  const release = catalog.release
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
  const history =
    result?.status === "ready" && id !== undefined
      ? await getBuilds(product)
      : undefined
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
        <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-6">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    data-product={result.release.product}
                    variant="outline"
                  >
                    {PRODUCTS[result.release.product]} ·{" "}
                    {result.release.version} · {result.release.locale}
                  </Badge>
                  <Badge variant="secondary">
                    品质 ID {labelValue(item.qualityName, item.qualityId)}
                  </Badge>
                </div>
                <div className="flex min-w-0 items-start gap-4">
                  <ItemIcon
                    version={result.release.version}
                    fileDataId={item.iconFileDataId}
                    name={item.name ?? `物品 #${item.id}`}
                  />
                  <div className="flex min-w-0 flex-col gap-2">
                    <h1
                      data-item-quality={item.qualityId ?? "unknown"}
                      className={cn(
                        "text-2xl font-semibold tracking-tight break-words sm:text-3xl",
                        qualityTextClass(item.qualityId)
                      )}
                    >
                      {item.name ?? `物品 #${item.id}`}
                    </h1>
                    <p className="text-muted-foreground">
                      基础物品等级 {rawNumber(item.baseItemLevel)}
                    </p>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="flex min-w-0 flex-col gap-4">
                <dl className="grid gap-4 sm:grid-cols-2">
                  {[
                    ["类别 ID", labelValue(item.className, item.classId)],
                    [
                      "子类别 ID",
                      labelValue(item.subclassName, item.subclassId),
                    ],
                    [
                      "装备部位",
                      labelValue(item.inventoryTypeName, item.inventoryType),
                    ],
                  ].map(([label, value]) => (
                    <div key={label} className="flex min-w-0 flex-col gap-1">
                      <dt className="text-sm text-muted-foreground">{label}</dt>
                      <dd className="font-medium break-words tabular-nums">
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>
                <Separator />
                <ItemExtendedDetails details={item.details} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>获得方式</CardTitle>
                <CardDescription>
                  当前版本尚未收录经验证的掉落、任务或商人获取数据。
                </CardDescription>
              </CardHeader>
            </Card>
          </div>
          <aside
            aria-label="物品基础信息与交易"
            className="flex min-w-0 flex-col gap-6"
          >
            <Card>
              <CardHeader>
                <CardTitle>基础信息</CardTitle>
                <CardDescription>
                  当前公开的游戏数据版本与发布批次。
                </CardDescription>
              </CardHeader>
              <CardContent>
                <dl className="flex flex-col gap-4">
                  {[
                    ["物品 ID", item.id],
                    ["产品", PRODUCTS[result.release.product]],
                    ["游戏版本", result.release.version],
                    ["发布批次", "#" + result.release.runId],
                    ["语言", result.release.locale],
                  ].map(([label, value]) => (
                    <div key={label} className="flex min-w-0 flex-col gap-1">
                      <dt className="text-sm text-muted-foreground">{label}</dt>
                      <dd className="font-medium break-words tabular-nums">
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </CardContent>
            </Card>
            <ItemTradeDetails details={item.details} />
          </aside>
        </div>
      )}
      {history && result?.status === "ready" && id !== undefined && (
        <ItemHistory
          key={id + ":" + result.release.runId}
          id={id}
          currentVersion={result.release.version}
          directoryStatus={history.status}
          builds={history.releases
            .filter((row) => row.version !== result.release.version)
            .map((row) => ({ version: row.version, runId: String(row.runId) }))}
        />
      )}
    </div>
  )
}
