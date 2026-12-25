// Supported public game products; availability comes from published releases.
export const PRODUCTS = {
  wowf: "无限服",
} as const

export type Product = keyof typeof PRODUCTS
export const DEFAULT_PRODUCT: Product = "wowf"
export const DEFAULT_LOCALE = "zhCN"

export function isProduct(value: unknown): value is Product {
  return typeof value === "string" && Object.hasOwn(PRODUCTS, value)
}
