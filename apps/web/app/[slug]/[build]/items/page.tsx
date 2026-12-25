import type { Metadata } from "next"
import { CatalogItems } from "@/components/catalog-items"
import { InvalidProductPage } from "@/components/invalid-product-page"
import type { PageSearchParams } from "@/lib/product-query"
import { resolveCatalogRoute } from "@/lib/product-route"

export const metadata: Metadata = { title: "物品搜索" }
export const dynamic = "force-dynamic"

export default async function ProductItems({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; build: string }>
  searchParams: Promise<PageSearchParams>
}) {
  const values = await searchParams
  const scope = await resolveCatalogRoute(
    (await params).slug,
    "/items",
    values,
    (await params).build
  )
  return scope?.product ? (
    <CatalogItems product={scope.product} build={scope.build} params={values} />
  ) : (
    <InvalidProductPage reason={scope?.error} />
  )
}
