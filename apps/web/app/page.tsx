import { InvalidProductPage } from "@/components/invalid-product-page"
import type { PageSearchParams } from "@/lib/product-query"
import { redirectLegacyProduct } from "@/lib/product-route"

export const dynamic = "force-dynamic"

export default async function LegacyHome({
  searchParams,
}: {
  searchParams: Promise<PageSearchParams>
}) {
  redirectLegacyProduct("/", await searchParams)
  return <InvalidProductPage />
}
