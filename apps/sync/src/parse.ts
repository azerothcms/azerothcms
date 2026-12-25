import { parse } from "csv-parse"
import { pipeline } from "node:stream/promises"
import type { ItemTable } from "./wago.ts"

export type Source = (table: ItemTable) => AsyncIterable<Uint8Array | string>
type Row = Record<string, string>
export type DetailHook = {
  fields: string[]
  validateHeaders: (headers: string[]) => void
  row: (row: Row, id: number, matched: boolean) => void
}

type Base = {
  classId: number | null
  subclassId: number | null
  icon: number | null
}
export type Item = Base & {
  id: number
  name: string
  quality: number | null
  level: number | null
  slot: number | null
}
const fields = {
  Item: ["ID", "ClassID", "SubclassID", "IconFileDataID"],
  ItemSparse: [
    "ID",
    "Display_lang",
    "OverallQualityID",
    "ItemLevel",
    "InventoryType",
  ],
}

export function numberField(row: Row, key: string) {
  const value = row[key]?.trim()
  if (!value && key !== "ID") return null
  if (
    !value ||
    !/^\d+$/.test(value) ||
    Number(value) > 4294967295 ||
    (key === "ID" && Number(value) === 0)
  )
    throw new Error("Invalid " + key)
  return Number(value)
}

async function read(
  source: Source,
  table: ItemTable,
  onRow: (row: Row) => void | Promise<void>,
  hook?: DetailHook
) {
  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    max_record_size: 1024 * 1024,
    columns: (headers: string[]) => {
      for (const key of fields[table]) {
        const count = headers.filter((h) => h === key).length
        if (count > 1 || (!count && (key === "ID" || key === "Display_lang")))
          throw new Error("Invalid " + table + " header: " + key)
      }
      hook?.validateHeaders(headers)
      const recognized = hook
        ? new Set([...fields[table], ...hook.fields])
        : new Set(fields[table])
      return headers.map((h) => (recognized.has(h) ? h : false))
    },
  })
  let count = 0
  await pipeline(source(table), parser, async (rows) => {
    for await (const row of rows) {
      count++
      const pending = onRow(row as Row)
      if (pending) await pending
    }
  })
  if (!count) throw new Error("Empty " + table)
  return count
}

export async function collect(
  source: Source,
  write: (rows: Item[]) => Promise<void>,
  detail?: DetailHook
) {
  const base = new Map<number, Base>()
  const seen = new Set<number>()
  let batch: Item[] = []
  let matched = 0,
    missingName = 0,
    sparseOnly = 0,
    paired = 0
  const itemRows = await read(source, "Item", (row) => {
    const id = numberField(row, "ID")!
    if (base.has(id)) throw new Error("Duplicate Item ID " + id)
    base.set(id, {
      classId: numberField(row, "ClassID"),
      subclassId: numberField(row, "SubclassID"),
      icon: numberField(row, "IconFileDataID"),
    })
  })
  const sparseRows = await read(
    source,
    "ItemSparse",
    (row) => {
      const id = numberField(row, "ID")!
      if (seen.has(id)) throw new Error("Duplicate ItemSparse ID " + id)
      seen.add(id)
      const item = base.get(id)
      detail?.row(row, id, !!item && !!row.Display_lang?.trim())
      if (!item) {
        sparseOnly++
        return
      }
      paired++
      const name = row.Display_lang!.trim()
      if (!name) {
        missingName++
        return
      }
      if (name.includes("\uFFFD") || [...name].length > 255)
        throw new Error("Invalid name for ID " + id)
      batch.push({
        ...item,
        id,
        name,
        quality: numberField(row, "OverallQualityID"),
        level: numberField(row, "ItemLevel"),
        slot: numberField(row, "InventoryType"),
      })
      matched++
      if (batch.length === 1000) {
        const full = batch
        batch = []
        return write(full)
      }
    },
    detail
  )
  if (batch.length) await write(batch)
  if (!matched) throw new Error("No matching items")
  return {
    itemRows,
    sparseRows,
    matched,
    missingName,
    sparseOnly,
    itemOnly: itemRows - paired,
  }
}
