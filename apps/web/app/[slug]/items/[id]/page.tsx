import { InvalidProductPage } from "@/components/invalid-product-page"
import { detailPath, type PageSearchParams } from "@/lib/product-query"
import { redirectLegacyProduct } from "@/lib/product-route"
export const dynamic = "force-dynamic"
export default async function LegacyPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>
  searchParams: Promise<PageSearchParams>
}) {
  const { slug, id } = await params
  redirectLegacyProduct(slug, detailPath(id), await searchParams)
  return <InvalidProductPage />
}
