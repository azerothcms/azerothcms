import {
  DEFAULT_PRODUCT,
  isProduct,
  type Product,
} from "@workspace/database/products"

export function parseProduct(value: string | string[] | undefined) {
  if (value === undefined)
    return { valid: true as const, product: DEFAULT_PRODUCT }
  if (!isProduct(value)) return { valid: false as const }
  return { valid: true as const, product: value }
}

export function productHref(
  path: "/" | "/items",
  product: Product,
  query?: string
) {
  const params = new URLSearchParams()
  if (product !== DEFAULT_PRODUCT) params.set("product", product)
  if (query) params.set("q", query)
  const search = params.toString()
  return search ? path + "?" + search : path
}
