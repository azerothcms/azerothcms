import {
  DEFAULT_PRODUCT,
  isProduct,
  type Product,
} from "@workspace/database/products"

export const PRODUCT_SLUGS = {
  wow: "retail",
  wow_classic: "classic",
  wow_classic_era: "era",
  wowf: "forever",
  wow_classic_titan: "titan",
  wow_anniversary: "anniversary",
} as const satisfies Record<Product, string>

export type ProductRoutePath = "/" | "/items" | `/items/${string}`
export type PageSearchParams = Record<string, string | string[] | undefined>

export function productSlug(product: Product) {
  return PRODUCT_SLUGS[product]
}

export function productFromSlug(slug: unknown): Product | undefined {
  return (Object.keys(PRODUCT_SLUGS) as Product[]).find(
    (product) => PRODUCT_SLUGS[product] === slug
  )
}

export function productFromPath(pathname: string): Product | undefined {
  if (!pathname.startsWith("/")) return undefined
  const segment = pathname.split("/")[1]
  try {
    return segment ? productFromSlug(decodeURIComponent(segment)) : undefined
  } catch {
    return undefined
  }
}

// JSON API callers retain the historical product query contract.
export function parseProduct(value: string | string[] | undefined) {
  if (value === undefined)
    return { valid: true as const, product: DEFAULT_PRODUCT }
  if (!isProduct(value)) return { valid: false as const }
  return { valid: true as const, product: value }
}

export function parseCanonicalProductQuery(
  product: Product,
  value: string | string[] | undefined
) {
  if (value === undefined) return { valid: true as const, redirect: false }
  if (value === product) return { valid: true as const, redirect: true }
  return { valid: false as const }
}

export function productPath(path: ProductRoutePath, product: Product) {
  return "/" + productSlug(product) + (path === "/" ? "" : path)
}

export function detailPath(id: string | number): `/items/${string}` {
  return `/items/${encodeURIComponent(String(id))}`
}

export function canonicalProductHref(
  path: ProductRoutePath,
  product: Product,
  values: PageSearchParams
) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (key === "product" || value === undefined) continue
    for (const part of Array.isArray(value) ? value : [value])
      params.append(key, part)
  }
  const search = params.toString()
  const target = productPath(path, product)
  return search ? target + "?" + search : target
}

export function productHref(
  path: "/" | "/items",
  product: Product,
  query?: string
) {
  return canonicalProductHref(path, product, { q: query || undefined })
}
