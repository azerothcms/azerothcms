import { InvalidProductPage } from "@/components/invalid-product-page"
import { type PageSearchParams } from "@/lib/product-query"
import { redirectLegacyProduct } from "@/lib/product-route"
export const dynamic = "force-dynamic"
export default async function LegacyPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<PageSearchParams>
}) {
  const { slug } = await params
  redirectLegacyProduct(slug, "/items", await searchParams)
  return <InvalidProductPage />
}
