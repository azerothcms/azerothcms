import { CatalogItemDetail } from "@/components/catalog-item-detail"
import { InvalidProductPage } from "@/components/invalid-product-page"
import { detailPath, type PageSearchParams } from "@/lib/product-query"
import { resolvePageProduct } from "@/lib/product-route"
export const dynamic = "force-dynamic"
export const metadata = { title: "物品详情" }
export default async function ItemDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<PageSearchParams>
}) {
  const { id } = await params
  const values = await searchParams
  const product = resolvePageProduct(detailPath(id), values)
  return product ? (
    <CatalogItemDetail product={product} rawId={id} params={values} />
  ) : (
    <InvalidProductPage />
  )
}
