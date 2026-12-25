import type { Metadata } from "next"
import { CatalogItemDetail } from "@/components/catalog-item-detail"
import { InvalidProductPage } from "@/components/invalid-product-page"
import { detailPath, type PageSearchParams } from "@/lib/product-query"
import { resolveCanonicalProduct } from "@/lib/product-route"

export const metadata: Metadata = { title: "物品详情" }
export const dynamic = "force-dynamic"

export default async function ProductItemDetail({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>
  searchParams: Promise<PageSearchParams>
}) {
  const { slug, id } = await params
  const values = await searchParams
  const product = resolveCanonicalProduct(slug, detailPath(id), values)
  return product ? (
    <CatalogItemDetail product={product} rawId={id} params={values} />
  ) : (
    <InvalidProductPage />
  )
}
