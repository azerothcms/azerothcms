// Supported public game products; availability comes from published releases.
export const PRODUCTS = {
  wow: "正式服",
  wow_classic: "经典进度服",
  wow_classic_era: "经典旧世",
  wowf: "无限服",
  wow_classic_titan: "时光服",
  wow_anniversary: "燃烧远征周年服",
} as const

export type Product = keyof typeof PRODUCTS
export const DEFAULT_PRODUCT: Product = "wow"
export const DEFAULT_LOCALE = "zhCN"

export function isProduct(value: unknown): value is Product {
  return typeof value === "string" && Object.hasOwn(PRODUCTS, value)
}
