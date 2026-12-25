import "server-only"
import { notFound, permanentRedirect } from "next/navigation"
import {
  canonicalHref,
  parsePageScope,
  type PageSearchParams,
  type ProductRoutePath,
} from "./product-query"

export function resolvePageProduct(
  path: ProductRoutePath,
  params: PageSearchParams
) {
  const scope = parsePageScope(params)
  if (!scope.valid) return undefined
  if (params.product !== undefined)
    permanentRedirect(canonicalHref(path, params))
  return scope.product
}

export function redirectLegacyProduct(
  slug: string,
  path: ProductRoutePath,
  params: PageSearchParams
) {
  if (slug !== "forever") notFound()
  const scope = parsePageScope(params)
  if (scope.valid) permanentRedirect(canonicalHref(path, params))
}
