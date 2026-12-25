import "server-only"
import { notFound, permanentRedirect } from "next/navigation"
import type { Product } from "@workspace/database/products"
import {
  canonicalProductHref,
  parseCanonicalProductQuery,
  parseProduct,
  productFromSlug,
  type PageSearchParams,
  type ProductRoutePath,
} from "./product-query"

export function redirectLegacyProduct(
  path: ProductRoutePath,
  params: PageSearchParams
) {
  const input = parseProduct(params.product)
  if (input.valid)
    permanentRedirect(canonicalProductHref(path, input.product, params))
}

export function resolveCanonicalProduct(
  slug: string,
  path: ProductRoutePath,
  params: PageSearchParams
): Product | undefined {
  const product = productFromSlug(slug)
  if (!product) notFound()
  const query = parseCanonicalProductQuery(product, params.product)
  if (!query.valid) return undefined
  if (query.redirect)
    permanentRedirect(canonicalProductHref(path, product, params))
  return product
}
