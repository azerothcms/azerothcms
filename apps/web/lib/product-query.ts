import {
  DEFAULT_PRODUCT,
  isProduct,
  type Product,
} from "@workspace/database/products"

export type ProductRoutePath = "/" | "/items" | `/items/${string}`
export type PageSearchParams = Record<string, string | string[] | undefined>

export function parseProduct(value: string | string[] | undefined) {
  if (value === undefined)
    return { valid: true as const, product: DEFAULT_PRODUCT }
  if (!isProduct(value)) return { valid: false as const }
  return { valid: true as const, product: value }
}

// Page URLs have no product or Build scope. The API validates these separately.
export function parsePageScope(params: PageSearchParams) {
  const product = parseProduct(params.product)
  return product.valid && params.build === undefined
    ? product
    : { valid: false as const }
}

export function detailPath(id: string | number): `/items/${string}` {
  return `/items/${encodeURIComponent(String(id))}`
}

export function canonicalHref(
  path: ProductRoutePath,
  values: PageSearchParams
) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (key === "product" || key === "build" || value === undefined) continue
    for (const part of Array.isArray(value) ? value : [value])
      params.append(key, part)
  }
  const query = params.toString()
  return query ? path + "?" + query : path
}

export function productHref(
  path: "/" | "/items",
  _product: Product,
  query?: string
) {
  return canonicalHref(path, { q: query || undefined })
}
