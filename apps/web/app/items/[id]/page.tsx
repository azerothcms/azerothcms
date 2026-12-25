import type { Metadata } from "next"
import { InvalidProductPage } from "@/components/invalid-product-page"
import { detailPath, type PageSearchParams } from "@/lib/product-query"
import { redirectLegacyProduct } from "@/lib/product-route"

export const metadata: Metadata = { title: "物品详情" }
export const dynamic = "force-dynamic"

export default async function LegacyDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<PageSearchParams>
}) {
  redirectLegacyProduct(detailPath((await params).id), await searchParams)
  return <InvalidProductPage />
}
