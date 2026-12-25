import { CatalogHome } from "@/components/catalog-home"
import { InvalidProductPage } from "@/components/invalid-product-page"
import type { PageSearchParams } from "@/lib/product-query"
import { resolveCatalogRoute } from "@/lib/product-route"

export const dynamic = "force-dynamic"

export default async function ProductHome({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; build: string }>
  searchParams: Promise<PageSearchParams>
}) {
  const values = await searchParams
  const scope = await resolveCatalogRoute(
    (await params).slug,
    "/",
    values,
    (await params).build
  )
  return scope?.product ? (
    <CatalogHome product={scope.product} build={scope.build} params={values} />
  ) : (
    <InvalidProductPage reason={scope?.error} />
  )
}
