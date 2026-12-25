import { CatalogItems } from "@/components/catalog-items"
import { InvalidProductPage } from "@/components/invalid-product-page"
import type { PageSearchParams } from "@/lib/product-query"
import { resolvePageProduct } from "@/lib/product-route"
export const dynamic = "force-dynamic"
export const metadata = { title: "物品查询" }
export default async function Items({
  searchParams,
}: {
  searchParams: Promise<PageSearchParams>
}) {
  const values = await searchParams
  const product = resolvePageProduct("/items", values)
  return product ? (
    <CatalogItems product={product} params={values} />
  ) : (
    <InvalidProductPage />
  )
}
