import type { Metadata } from "next"
import { CatalogItems } from "@/components/catalog-items"
import { InvalidProductPage } from "@/components/invalid-product-page"
import type { PageSearchParams } from "@/lib/product-query"
import { resolveCanonicalProduct } from "@/lib/product-route"

export const metadata: Metadata = { title: "物品搜索" }
export const dynamic = "force-dynamic"

export default async function ProductItems({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<PageSearchParams>
}) {
  const values = await searchParams
  const product = resolveCanonicalProduct((await params).slug, "/items", values)
  return product ? (
    <CatalogItems product={product} params={values} />
  ) : (
    <InvalidProductPage />
  )
}
