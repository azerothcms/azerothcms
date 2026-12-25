import { DEFAULT_LOCALE, type Product } from "@workspace/database/products"
import {
  detailPath,
  parseProduct,
  productPath,
  type ProductRoutePath,
} from "./product-query.ts"
import { parseBuild } from "./build-query.ts"
import { parseSearchQuery } from "./search-query.ts"

type Params = Record<string, string | string[] | undefined>
type ItemLink = {
  product: Product
  build?: string
  query?: string
  page?: number
  pageSize?: number
  quality?: number
  classId?: number
  runId?: string
}

const uint32 = 0xffffffff

function parseDecimal(value: unknown, min: number, max: number) {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return undefined
  const number = Number(value)
  return Number.isSafeInteger(number) && number >= min && number <= max
    ? number
    : undefined
}

export function parseItemId(value: unknown) {
  return parseDecimal(value, 1, uint32)
}

function invalid(field: string, reason: string) {
  return { valid: false as const, field, reason }
}

export function parseItemList(params: Params) {
  const product = parseProduct(params.product)
  if (!product.valid) return invalid("product", "仅支持无限服（wowf）。")
  if (params.locale !== undefined && params.locale !== DEFAULT_LOCALE)
    return invalid("locale", "仅支持简体中文 zhCN。")
  const build = parseBuild(params.build)
  if (!build.valid) return invalid("build", "无效的 Build 参数。")
  const search = parseSearchQuery(params.q)
  if (!search.valid) return invalid("q", search.reason)
  const page =
    params.page === undefined ? 1 : parseDecimal(params.page, 1, 10_000)
  if (page === undefined)
    return invalid("page", "页码必须为 1 到 10000 的整数。")
  const pageSize =
    params.pageSize === undefined ? 20 : parseDecimal(params.pageSize, 1, 100)
  if (pageSize === undefined)
    return invalid("pageSize", "每页数量必须为 1 到 100 的整数。")
  const quality = parseDecimal(params.quality, 0, uint32)
  if (params.quality !== undefined && quality === undefined)
    return invalid("quality", "品质必须为有效的非负整数。")
  const classId = parseDecimal(params.classId, 0, uint32)
  if (params.classId !== undefined && classId === undefined)
    return invalid("classId", "分类必须为有效的非负整数。")
  const runId = parseItemId(params.runId)
  if (params.runId !== undefined && runId === undefined)
    return invalid("runId", "发布批次无效。")
  return {
    valid: true as const,
    product: product.product,
    ...(build.build !== undefined ? { build: build.build } : {}),
    query: /^\d+$/.test(search.query)
      ? String(Number(search.query))
      : search.query,
    page,
    pageSize,
    quality,
    classId,
    runId: runId === undefined ? undefined : String(runId),
  }
}

function itemHref(path: ProductRoutePath, input: ItemLink) {
  const params = new URLSearchParams()
  if (input.query) params.set("q", input.query)
  if (input.quality !== undefined) params.set("quality", String(input.quality))
  if (input.classId !== undefined) params.set("classId", String(input.classId))
  if (input.page !== undefined && input.page !== 1)
    params.set("page", String(input.page))
  if (input.pageSize !== undefined && input.pageSize !== 20)
    params.set("pageSize", String(input.pageSize))
  if (input.runId !== undefined) params.set("runId", input.runId)
  const search = params.toString()
  const target = productPath(path, input.product, input.build)
  return search ? target + "?" + search : target
}

export function itemListHref(input: ItemLink) {
  return itemHref("/items", input)
}

export function itemDetailHref(id: number, input: ItemLink) {
  return itemHref(detailPath(id), input)
}
