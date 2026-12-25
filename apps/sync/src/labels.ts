import { parse } from "csv-parse"
import { pipeline } from "node:stream/promises"
import type { LabelTable } from "./wago.ts"

export type LabelSource = (
  table: LabelTable
) => AsyncIterable<Uint8Array | string>
type Row = Record<string, string>

type ClassLabel = { classId: number; name: string }
type SubclassLabel = ClassLabel & { subclassId: number }
type QualityLabel = { qualityId: number; name: string }
type InventoryTypeLabel = { inventoryType: number; name: string }
type BindTypeLabel = { bonding: number; name: string }

// Explicit client enum-to-GlobalStrings keys, not inferred from enum spelling.
const inventoryTags = [
  "HEAD",
  "NECK",
  "SHOULDER",
  "BODY",
  "CHEST",
  "WAIST",
  "LEGS",
  "FEET",
  "WRIST",
  "HAND",
  "FINGER",
  "TRINKET",
  "WEAPON",
  "SHIELD",
  "RANGED",
  "CLOAK",
  "2HWEAPON",
  "BAG",
  "TABARD",
  "ROBE",
  "WEAPONMAINHAND",
  "WEAPONOFFHAND",
  "HOLDABLE",
  "AMMO",
  "THROWN",
  "RANGEDRIGHT",
  "QUIVER",
  "RELIC",
].map((suffix) => "INVTYPE_" + suffix)
const bindTags = [
  "ITEM_BIND_ON_PICKUP",
  "ITEM_BIND_ON_EQUIP",
  "ITEM_BIND_ON_USE",
  "ITEM_BIND_QUEST",
]

const fields: Record<LabelTable, string[]> = {
  ItemClass: ["ClassID", "ClassName_lang"],
  ItemSubClass: [
    "ClassID",
    "SubClassID",
    "DisplayName_lang",
    "VerboseName_lang",
  ],
  GlobalStrings: ["BaseTag", "TagText_lang"],
}

async function read(
  source: LabelSource,
  table: LabelTable,
  onRow: (row: Row) => void
) {
  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    max_record_size: 1024 * 1024,
    columns: (headers: string[]) => {
      for (const key of fields[table])
        if (headers.filter((header) => header === key).length !== 1)
          throw new Error(`Invalid ${table} header: ${key}`)
      return headers.map((header) =>
        fields[table].includes(header) ? header : false
      )
    },
  })
  await pipeline(source(table), parser, async (rows) => {
    for await (const row of rows) onRow(row as Row)
  })
}

function id(value: string | undefined, field: string) {
  const text = value?.trim()
  if (!text || !/^\d+$/.test(text) || Number(text) > 0xffffffff)
    throw new Error("Invalid " + field)
  return Number(text)
}

function name(value: string | undefined, field: string) {
  const text = value?.trim()
  if (!text || /[\u0000\uFFFD]/.test(text) || [...text].length > 255)
    throw new Error("Invalid " + field)
  return text
}

function put<K, V>(map: Map<K, V>, key: K, value: V, table: LabelTable) {
  if (map.has(key)) throw new Error(`Duplicate ${table} label: ${key}`)
  map.set(key, value)
}

export async function collectLabels(source: LabelSource) {
  const classes = new Map<number, ClassLabel>()
  const subclasses = new Map<string, SubclassLabel>()
  const qualities = new Map<number, QualityLabel>()
  const inventoryTypes = new Map<number, InventoryTypeLabel>()
  const bindTypes = new Map<number, BindTypeLabel>()
  await read(source, "ItemClass", (row) => {
    const classId = id(row.ClassID, "ClassID")
    put(
      classes,
      classId,
      { classId, name: name(row.ClassName_lang, "ClassName_lang") },
      "ItemClass"
    )
  })
  await read(source, "ItemSubClass", (row) => {
    const classId = id(row.ClassID, "ClassID")
    // Classic Era / Forever include a non-item sentinel, not an unsigned subclass ID.
    if (
      classId === 0 &&
      row.SubClassID?.trim() === "-1" &&
      row.DisplayName_lang?.trim() === "NewItem"
    )
      return
    const subclassId = id(row.SubClassID, "SubClassID")
    const label = row.VerboseName_lang?.trim()
      ? name(row.VerboseName_lang, "VerboseName_lang")
      : name(row.DisplayName_lang, "DisplayName_lang")
    put(
      subclasses,
      `${classId}:${subclassId}`,
      { classId, subclassId, name: label },
      "ItemSubClass"
    )
  })
  await read(source, "GlobalStrings", (row) => {
    // Exact documented keys only: ignore unrelated and unverified UI strings.
    const tag = row.BaseTag ?? ""
    const match = /^ITEM_QUALITY([0-8])_DESC$/.exec(tag)
    if (match) {
      const qualityId = Number(match[1])
      put(
        qualities,
        qualityId,
        { qualityId, name: name(row.TagText_lang, "TagText_lang") },
        "GlobalStrings"
      )
    }
    const inventoryType = inventoryTags.indexOf(tag) + 1
    if (inventoryType > 0)
      put(
        inventoryTypes,
        inventoryType,
        { inventoryType, name: name(row.TagText_lang, "TagText_lang") },
        "GlobalStrings"
      )
    const bonding = bindTags.indexOf(tag) + 1
    if (bonding > 0)
      put(
        bindTypes,
        bonding,
        { bonding, name: name(row.TagText_lang, "TagText_lang") },
        "GlobalStrings"
      )
  })
  if (!classes.size || !subclasses.size)
    throw new Error("Empty item class or subclass labels")
  if (qualities.size !== 9) throw new Error("Incomplete item quality labels")
  if (inventoryTypes.size !== inventoryTags.length)
    throw new Error("Incomplete item inventory type labels")
  if (bindTypes.size !== bindTags.length)
    throw new Error("Incomplete item bind type labels")
  return {
    classes: [...classes.values()].sort((a, b) => a.classId - b.classId),
    subclasses: [...subclasses.values()].sort(
      (a, b) => a.classId - b.classId || a.subclassId - b.subclassId
    ),
    qualities: [...qualities.values()].sort(
      (a, b) => a.qualityId - b.qualityId
    ),
    inventoryTypes: [...inventoryTypes.values()].sort(
      (a, b) => a.inventoryType - b.inventoryType
    ),
    bindTypes: [...bindTypes.values()].sort((a, b) => a.bonding - b.bonding),
  }
}
