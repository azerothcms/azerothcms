import { CatalogHome } from "@/components/catalog-home"
import { InvalidProductPage } from "@/components/invalid-product-page"
import type { PageSearchParams } from "@/lib/product-query"
import { resolvePageProduct } from "@/lib/product-route"
export const dynamic = "force-dynamic"
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<PageSearchParams>
}) {
  const values = await searchParams
  const product = resolvePageProduct("/", values)
  return product ? (
    <CatalogHome product={product} params={values} />
  ) : (
    <InvalidProductPage />
  )
}
