import { parse } from "csv-parse"
import { pipeline } from "node:stream/promises"
import { numberField } from "./parse.ts"

type CsvRow = Record<string, string>
export type DetailSource = AsyncIterable<Uint8Array | string>
export type DetailRow = {
  id: number
  name: string
  quality: number | null
  level: number | null
  slot: number | null
  requiredLevel: number | null
  stackable: number | null
  maxCount: number | null
  buyPrice: number | null
  sellPrice: number | null
  vendorStackCount: number | null
  maxDurability: number | null
  itemDelay: number | null
  description: string | null
  bonding: number | null
  damageType: number | null
  minDamage: (number | null)[]
  maxDamage: (number | null)[]
}

const damageIndices = [0, 1, 2, 3, 4]
const damageFields = [
  ...damageIndices.map((i) => "MinDamage_" + i),
  ...damageIndices.map((i) => "MaxDamage_" + i),
]

export const detailFields = [
  "ID",
  "Display_lang",
  "OverallQualityID",
  "ItemLevel",
  "InventoryType",
  "RequiredLevel",
  "Stackable",
  "MaxCount",
  "BuyPrice",
  "SellPrice",
  "VendorStackCount",
  "MaxDurability",
  "ItemDelay",
  "Description_lang",
  "Bonding",
  "DamageType",
  ...damageFields,
]

function numeric(row: CsvRow, key: string, min: number, max: number) {
  const value = row[key]?.trim()
  if (!value) return null
  const pattern = min < 0 ? /^-?\d+$/ : /^\d+$/
  const number = Number(value)
  if (
    !pattern.test(value) ||
    !Number.isInteger(number) ||
    number < min ||
    number > max
  )
    throw new Error("Invalid " + key)
  return number
}

export function detailRow(row: CsvRow, id: number): DetailRow {
  const name = row.Display_lang!.trim()
  if (name.includes("\uFFFD") || [...name].length > 255)
    throw new Error("Invalid name for ID " + id)
  const description = row.Description_lang ?? null
  if (
    description !== null &&
    (/[\u0000\uFFFD]/.test(description) ||
      Buffer.byteLength(description, "utf8") > 16 * 1024)
  )
    throw new Error("Invalid Description_lang for ID " + id)
  const minDamage = damageIndices.map((i) =>
    numeric(row, "MinDamage_" + i, 0, 0xffff)
  )
  const maxDamage = damageIndices.map((i) =>
    numeric(row, "MaxDamage_" + i, 0, 0xffff)
  )
  // Preserve source anomalies (e.g. classic build 5.5.4.71317 ID 1117
  // has min=1/max=0). Consumers must suppress invalid ranges, not repair them.
  return {
    id,
    name,
    quality: numberField(row, "OverallQualityID"),
    level: numberField(row, "ItemLevel"),
    slot: numberField(row, "InventoryType"),
    requiredLevel: numeric(row, "RequiredLevel", -128, 127),
    stackable: numeric(row, "Stackable", -2147483648, 2147483647),
    maxCount: numeric(row, "MaxCount", -2147483648, 2147483647),
    buyPrice: numeric(row, "BuyPrice", 0, 0xffffffff),
    sellPrice: numeric(row, "SellPrice", 0, 0xffffffff),
    vendorStackCount: numeric(row, "VendorStackCount", 0, 0xffffffff),
    maxDurability: numeric(row, "MaxDurability", 0, 0xffffffff),
    itemDelay: numeric(row, "ItemDelay", 0, 0xffff),
    description,
    bonding: numeric(row, "Bonding", 0, 0xff),
    damageType: numeric(row, "DamageType", 0, 0xff),
    minDamage,
    maxDamage,
  }
}

// csv-parse handles quoting and line breaks; fatal streaming decoding also
// rejects malformed UTF-8 instead of silently replacing source bytes.
async function* utf8(source: DetailSource) {
  const decoder = new TextDecoder("utf-8", { fatal: true })
  for await (const chunk of source) {
    const value = decoder.decode(
      typeof chunk === "string" ? Buffer.from(chunk) : chunk,
      { stream: true }
    )
    if (value) yield value
  }
  const end = decoder.decode()
  if (end) yield end
}

export function validateDetailHeaders(headers: string[]) {
  for (const key of detailFields) {
    const count = headers.filter((header) => header === key).length
    if (count > 1 || (!count && (key === "ID" || key === "Display_lang")))
      throw new Error("Invalid ItemSparse header: " + key)
  }
  const damageColumns = damageFields.filter((field) =>
    headers.includes(field)
  ).length
  if (damageColumns !== 0 && damageColumns !== damageFields.length)
    throw new Error("Incomplete ItemSparse damage columns")
}

export async function collectDetails(
  source: DetailSource,
  expectedRows: number,
  write: (rows: DetailRow[]) => Promise<void>
) {
  if (!Number.isSafeInteger(expectedRows) || expectedRows < 1)
    throw new Error("Invalid expected detail row count")
  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    max_record_size: 1024 * 1024,
    columns: (headers: string[]) => {
      validateDetailHeaders(headers)
      return headers.map((header) =>
        detailFields.includes(header) ? header : false
      )
    },
  })
  const seen = new Set<number>()
  let batch: DetailRow[] = []
  await pipeline(utf8(source), parser, async (rows) => {
    for await (const row of rows) {
      const data = row as CsvRow
      const id = numberField(data, "ID")!
      if (seen.has(id)) throw new Error("Duplicate ItemSparse ID " + id)
      seen.add(id)
      if (seen.size > expectedRows)
        throw new Error("ItemSparse source row count changed")
      batch.push(detailRow(data, id))
      // Cap the batch even if every description has the maximum allowed length.
      if (batch.length === 250) {
        await write(batch)
        batch = []
      }
    }
  })
  if (seen.size !== expectedRows)
    throw new Error("ItemSparse source row count changed")
  if (batch.length) await write(batch)
  return seen.size
}
