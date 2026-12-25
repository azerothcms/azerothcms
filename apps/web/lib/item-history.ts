import type { findReleaseItem } from "@workspace/database"
import { DEFAULT_LOCALE, DEFAULT_PRODUCT } from "@workspace/database/products"
import { isFullBuild } from "./build-query.ts"
import { parseItemId } from "./item-query.ts"

export type HistoricalItem = NonNullable<
  Awaited<ReturnType<typeof findReleaseItem>>
>
export type HistoryBuild = { version: string; runId: string }
type HistoryResult =
  | { status: "ready"; item: HistoricalItem }
  | { status: "missing" | "changed" | "not-published" | "error" }

export function historyItemUrl(id: number, build: HistoryBuild) {
  if (
    parseItemId(String(id)) !== id ||
    !isFullBuild(build.version) ||
    parseItemId(build.runId) === undefined
  )
    throw Error("Invalid history scope")
  const query = new URLSearchParams({
    product: DEFAULT_PRODUCT,
    build: build.version,
    runId: build.runId,
  })
  return "/api/items/" + id + "?" + query
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
const nullableNumber = (v: unknown) =>
  v === null || (typeof v === "number" && Number.isSafeInteger(v))
const nullableText = (v: unknown) => v === null || typeof v === "string"

export function validHistoryItem(
  value: unknown,
  id: number,
  build: HistoryBuild
): value is { item: HistoricalItem } {
  if (
    !object(value) ||
    value.product !== DEFAULT_PRODUCT ||
    value.locale !== DEFAULT_LOCALE ||
    value.version !== build.version ||
    value.runId !== build.runId ||
    !object(value.item)
  )
    return false
  const item = value.item
  if (
    item.id !== id ||
    ![
      "name",
      "className",
      "subclassName",
      "qualityName",
      "inventoryTypeName",
    ].every((k) => nullableText(item[k])) ||
    ![
      "iconFileDataId",
      "qualityId",
      "baseItemLevel",
      "classId",
      "subclassId",
      "inventoryType",
    ].every((k) => nullableNumber(item[k]))
  )
    return false
  if (item.details === null) return true
  const d = item.details
  if (
    !object(d) ||
    ![
      "requiredLevel",
      "stackable",
      "maxCount",
      "buyPrice",
      "sellPrice",
      "vendorStackCount",
      "maxDurability",
      "itemDelay",
      "bonding",
      "damageType",
    ].every((k) => nullableNumber(d[k])) ||
    !["description", "bindingName"].every((k) => nullableText(d[k]))
  )
    return false
  return (
    d.damageRanges === null ||
    (Array.isArray(d.damageRanges) &&
      d.damageRanges.length === 5 &&
      d.damageRanges.every(
        (r) => object(r) && nullableNumber(r.min) && nullableNumber(r.max)
      ))
  )
}

export async function loadHistoryItem(
  id: number,
  build: HistoryBuild,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch
): Promise<HistoryResult> {
  try {
    const response = await fetcher(historyItemUrl(id, build), {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal,
    })
    if (response.status === 409) return { status: "changed" }
    if (response.status === 404) {
      const body: unknown = await response.json()
      if (object(body) && object(body.error)) {
        if (body.error.code === "ITEM_NOT_FOUND") return { status: "missing" }
        if (body.error.code === "BUILD_NOT_PUBLISHED")
          return { status: "not-published" }
      }
      return { status: "error" }
    }
    if (!response.ok) return { status: "error" }
    const data: unknown = await response.json()
    return validHistoryItem(data, id, build)
      ? { status: "ready", item: data.item }
      : { status: "error" }
  } catch {
    return { status: "error" }
  }
}
