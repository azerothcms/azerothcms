import type { Metadata } from "next"
import { InvalidProductPage } from "@/components/invalid-product-page"
import type { PageSearchParams } from "@/lib/product-query"
import { redirectLegacyProduct } from "@/lib/product-route"

export const metadata: Metadata = { title: "物品搜索" }
export const dynamic = "force-dynamic"

export default async function LegacyItems({
  searchParams,
}: {
  searchParams: Promise<PageSearchParams>
}) {
  redirectLegacyProduct("/items", await searchParams)
  return <InvalidProductPage />
}
