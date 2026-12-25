import { CatalogHome } from "@/components/catalog-home"
import { InvalidProductPage } from "@/components/invalid-product-page"
import type { PageSearchParams } from "@/lib/product-query"
import { resolveCanonicalProduct } from "@/lib/product-route"

export const dynamic = "force-dynamic"

export default async function ProductHome({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<PageSearchParams>
}) {
  const product = resolveCanonicalProduct(
    (await params).slug,
    "/",
    await searchParams
  )
  return product ? <CatalogHome product={product} /> : <InvalidProductPage />
}
