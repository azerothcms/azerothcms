import type { Metadata } from "next"
import { CatalogItemDetail } from "@/components/catalog-item-detail"
import { InvalidProductPage } from "@/components/invalid-product-page"
import { detailPath, type PageSearchParams } from "@/lib/product-query"
import { resolveCatalogRoute } from "@/lib/product-route"

export const metadata: Metadata = { title: "物品详情" }
export const dynamic = "force-dynamic"

export default async function ProductItemDetail({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; build: string; id: string }>
  searchParams: Promise<PageSearchParams>
}) {
  const { slug, build, id } = await params
  const values = await searchParams
  const scope = await resolveCatalogRoute(slug, detailPath(id), values, build)
  return scope?.product ? (
    <CatalogItemDetail
      product={scope.product}
      build={scope.build}
      rawId={id}
      params={values}
    />
  ) : (
    <InvalidProductPage reason={scope?.error} />
  )
}
