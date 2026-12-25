import { and, asc, eq, sql } from "drizzle-orm"
import type { MySql2Database } from "drizzle-orm/mysql2"
import { DEFAULT_PRODUCT, isProduct } from "./products.ts"
import {
  buildReleases,
  builds,
  itemBindTypes,
  itemClasses,
  itemDetails,
  itemInventoryTypes,
  itemLocales,
  itemQualities,
  items,
  itemSubclasses,
  releases,
  runs,
} from "./schema.ts"

const itemListFields = {
  id: items.itemId,
  name: itemLocales.name,
  iconFileDataId: items.iconFileDataId,
  qualityId: items.qualityId,
  baseItemLevel: items.baseItemLevel,
  classId: items.classId,
  subclassId: items.subclassId,
  className: itemClasses.name,
  subclassName: itemSubclasses.name,
  qualityName: itemQualities.name,
}
const itemDetailFields = {
  ...itemListFields,
  inventoryType: items.inventoryType,
  inventoryTypeName: itemInventoryTypes.name,
}

type RawItemDetails = Omit<
  typeof itemDetails.$inferSelect,
  "runId" | "locale" | "itemId"
>

export type DamageRange = { min: number | null; max: number | null }

export type ItemDetails = Omit<
  RawItemDetails,
  `minDamage${number}` | `maxDamage${number}`
> & {
  bindingName: string | null
  damageRanges: DamageRange[] | null
}

// Include a non-null key in the nested selection, so an all-null detail row
// is still distinguishable from an absent sidecar row after the left join.
const detailProjection = {
  itemId: itemDetails.itemId,
  requiredLevel: itemDetails.requiredLevel,
  stackable: itemDetails.stackable,
  maxCount: itemDetails.maxCount,
  buyPrice: itemDetails.buyPrice,
  sellPrice: itemDetails.sellPrice,
  vendorStackCount: itemDetails.vendorStackCount,
  maxDurability: itemDetails.maxDurability,
  itemDelay: itemDetails.itemDelay,
  description: itemDetails.description,
  bonding: itemDetails.bonding,
  damageType: itemDetails.damageType,
  bindingName: itemBindTypes.name,
  minDamage0: itemDetails.minDamage0,
  maxDamage0: itemDetails.maxDamage0,
  minDamage1: itemDetails.minDamage1,
  maxDamage1: itemDetails.maxDamage1,
  minDamage2: itemDetails.minDamage2,
  maxDamage2: itemDetails.maxDamage2,
  minDamage3: itemDetails.minDamage3,
  maxDamage3: itemDetails.maxDamage3,
  minDamage4: itemDetails.minDamage4,
  maxDamage4: itemDetails.maxDamage4,
}

function detailValues(
  row:
    | (RawItemDetails & { itemId: number | null; bindingName: string | null })
    | null
): ItemDetails | null {
  if (!row || row.itemId === null) return null
  const {
    itemId,
    minDamage0,
    maxDamage0,
    minDamage1,
    maxDamage1,
    minDamage2,
    maxDamage2,
    minDamage3,
    maxDamage3,
    minDamage4,
    maxDamage4,
    ...values
  } = row
  const damageRanges: DamageRange[] = [
    { min: minDamage0, max: maxDamage0 },
    { min: minDamage1, max: maxDamage1 },
    { min: minDamage2, max: maxDamage2 },
    { min: minDamage3, max: maxDamage3 },
    { min: minDamage4, max: maxDamage4 },
  ]
  return {
    ...values,
    damageRanges: damageRanges.some(
      ({ min, max }) => min !== null || max !== null
    )
      ? damageRanges
      : null,
  }
}

function detailCondition(locale: string) {
  return and(
    eq(itemDetails.runId, items.runId),
    eq(itemDetails.locale, locale),
    eq(itemDetails.itemId, items.itemId)
  )
}

// Match optional labels to the exact item run and requested locale. In
// particular, subclass IDs are meaningful only together with their class.
function labelConditions(locale: string) {
  return {
    classes: and(
      eq(itemClasses.runId, items.runId),
      eq(itemClasses.locale, locale),
      eq(itemClasses.classId, items.classId)
    ),
    subclasses: and(
      eq(itemSubclasses.runId, items.runId),
      eq(itemSubclasses.locale, locale),
      eq(itemSubclasses.classId, items.classId),
      eq(itemSubclasses.subclassId, items.subclassId)
    ),
    qualities: and(
      eq(itemQualities.runId, items.runId),
      eq(itemQualities.locale, locale),
      eq(itemQualities.qualityId, items.qualityId)
    ),
  }
}

// Read the release and its item in one statement so a publish cannot mix batches.
export async function findPublishedItem(
  db: MySql2Database,
  product: string,
  locale: string,
  id: number
) {
  if (!isProduct(product)) return undefined
  const labels = labelConditions(locale)
  const [row] = await db
    .select({
      version: builds.version,
      runId: runs.id,
      ...itemDetailFields,
      details: detailProjection,
    })
    .from(releases)
    .innerJoin(runs, eq(runs.id, releases.runId))
    .innerJoin(builds, eq(builds.id, runs.buildId))
    .innerJoin(items, eq(items.runId, runs.id))
    .innerJoin(
      itemLocales,
      and(
        eq(itemLocales.runId, runs.id),
        eq(itemLocales.itemId, items.itemId),
        eq(itemLocales.locale, releases.locale)
      )
    )
    .leftJoin(itemClasses, labels.classes)
    .leftJoin(itemSubclasses, labels.subclasses)
    .leftJoin(itemQualities, labels.qualities)
    .leftJoin(itemDetails, detailCondition(locale))
    .leftJoin(
      itemInventoryTypes,
      and(
        eq(itemInventoryTypes.runId, items.runId),
        eq(itemInventoryTypes.locale, locale),
        eq(itemInventoryTypes.inventoryType, items.inventoryType)
      )
    )
    .leftJoin(
      itemBindTypes,
      and(
        eq(itemBindTypes.runId, items.runId),
        eq(itemBindTypes.locale, locale),
        eq(itemBindTypes.bonding, itemDetails.bonding)
      )
    )
    .where(
      and(
        sql`BINARY ${releases.product} = BINARY ${product}`,
        eq(releases.locale, locale),
        eq(runs.status, "ready"),
        eq(items.itemId, id)
      )
    )
    .limit(1)
  return row ? { ...row, details: detailValues(row.details) } : undefined
}

// Read the current release once; searches then use this immutable ready batch.
export async function findPublishedRelease(
  db: MySql2Database,
  product: string,
  locale: string
) {
  if (!isProduct(product)) return undefined
  const [row] = await db
    .select({
      version: builds.version,
      runId: runs.id,
      product: releases.product,
      locale: releases.locale,
      matchedRows: runs.matchedRows,
      itemRows: runs.itemRows,
    })
    .from(releases)
    .innerJoin(runs, eq(runs.id, releases.runId))
    .innerJoin(builds, eq(builds.id, runs.buildId))
    .where(
      and(
        sql`BINARY ${releases.product} = BINARY ${product}`,
        eq(releases.locale, locale),
        eq(runs.status, "ready")
      )
    )
    .limit(1)
  return row
}

// List only explicitly published, ready releases in this locale.
export async function listPublishedReleases(
  db: MySql2Database,
  locale: string
) {
  return db
    .select({
      version: builds.version,
      runId: runs.id,
      product: releases.product,
      locale: releases.locale,
      matchedRows: runs.matchedRows,
      itemRows: runs.itemRows,
    })
    .from(releases)
    .innerJoin(runs, eq(runs.id, releases.runId))
    .innerJoin(builds, eq(builds.id, runs.buildId))
    .where(
      and(
        sql`BINARY ${releases.product} = BINARY ${DEFAULT_PRODUCT}`,
        eq(releases.locale, locale),
        eq(runs.status, "ready")
      )
    )
    .orderBy(asc(releases.product))
}

const publishedBuildFields = {
  version: builds.version,
  runId: runs.id,
  product: buildReleases.product,
  locale: buildReleases.locale,
  matchedRows: runs.matchedRows,
  itemRows: runs.itemRows,
}

function publishedBuildsQuery(
  db: MySql2Database,
  product: string,
  locale: string,
  version?: string
) {
  return db
    .select(publishedBuildFields)
    .from(buildReleases)
    .innerJoin(runs, eq(runs.id, buildReleases.runId))
    .innerJoin(builds, eq(builds.id, buildReleases.buildId))
    .where(
      and(
        sql`BINARY ${buildReleases.product} = BINARY ${product}`,
        eq(buildReleases.locale, locale),
        eq(runs.status, "ready"),
        version === undefined
          ? undefined
          : sql`BINARY ${builds.version} = BINARY ${version}`
      )
    )
}

export async function listPublishedBuilds(
  db: MySql2Database,
  product: string,
  locale: string
) {
  if (!isProduct(product)) return []
  return publishedBuildsQuery(db, product, locale).orderBy(asc(builds.version))
}

export async function findPublishedBuild(
  db: MySql2Database,
  product: string,
  locale: string,
  version: string
) {
  if (!isProduct(product)) return undefined
  const [row] = await publishedBuildsQuery(db, product, locale, version).limit(
    1
  )
  return row
}

export type ItemListOptions = {
  quality?: number
  classId?: number
  page?: number
  pageSize?: number
}

export async function searchReleaseItems(
  db: MySql2Database,
  runId: number,
  locale: string,
  query: string,
  options: ItemListOptions = {}
) {
  const { page = 1, pageSize = 20, quality, classId } = options
  if (
    !Number.isInteger(page) ||
    page < 1 ||
    page > 10_000 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  )
    throw new RangeError("Invalid item pagination")
  const numeric = /^\d+$/.test(query)
  const id = numeric ? Number(query) : undefined
  if (numeric && (!Number.isSafeInteger(id) || id! < 1 || id! > 0xffffffff))
    return []
  // Name search treats SQL wildcard characters literally and uses a bounded prefix.
  const prefix = query.replace(/[!%_]/g, "!$&") + "%"
  const filter = numeric
    ? eq(items.itemId, id!)
    : query
      ? sql`${itemLocales.name} LIKE ${prefix} ESCAPE '!'`
      : undefined
  const labels = labelConditions(locale)
  return db
    .select(itemListFields)
    .from(items)
    .leftJoin(
      itemLocales,
      and(
        eq(itemLocales.runId, items.runId),
        eq(itemLocales.itemId, items.itemId),
        eq(itemLocales.locale, locale)
      )
    )
    .leftJoin(itemClasses, labels.classes)
    .leftJoin(itemSubclasses, labels.subclasses)
    .leftJoin(itemQualities, labels.qualities)
    .where(
      and(
        eq(items.runId, runId),
        filter,
        quality === undefined ? undefined : eq(items.qualityId, quality),
        classId === undefined ? undefined : eq(items.classId, classId)
      )
    )
    .orderBy(asc(items.itemId))
    .limit(pageSize + 1)
    .offset((page - 1) * pageSize)
}

// The caller resolves a published release once; detail uses its immutable run.
export async function findReleaseItem(
  db: MySql2Database,
  runId: number,
  locale: string,
  id: number
) {
  if (!Number.isInteger(id) || id < 1 || id > 0xffffffff) return undefined
  const labels = labelConditions(locale)
  const [row] = await db
    .select({ ...itemDetailFields, details: detailProjection })
    .from(items)
    .leftJoin(
      itemLocales,
      and(
        eq(itemLocales.runId, items.runId),
        eq(itemLocales.itemId, items.itemId),
        eq(itemLocales.locale, locale)
      )
    )
    .leftJoin(itemClasses, labels.classes)
    .leftJoin(itemSubclasses, labels.subclasses)
    .leftJoin(itemQualities, labels.qualities)
    .leftJoin(itemDetails, detailCondition(locale))
    .leftJoin(
      itemInventoryTypes,
      and(
        eq(itemInventoryTypes.runId, items.runId),
        eq(itemInventoryTypes.locale, locale),
        eq(itemInventoryTypes.inventoryType, items.inventoryType)
      )
    )
    .leftJoin(
      itemBindTypes,
      and(
        eq(itemBindTypes.runId, items.runId),
        eq(itemBindTypes.locale, locale),
        eq(itemBindTypes.bonding, itemDetails.bonding)
      )
    )
    .where(and(eq(items.runId, runId), eq(items.itemId, id)))
    .limit(1)
  return row ? { ...row, details: detailValues(row.details) } : undefined
}

// Read both option sets in one statement, so a dictionary replacement cannot
// expose a mixture of old and new class/quality labels to the filter controls.
export async function listReleaseItemLabelOptions(
  db: MySql2Database,
  runId: number,
  locale: string
) {
  const rows = await db
    .select({
      kind: sql<"class" | "quality">`'class'`,
      id: itemClasses.classId,
      name: itemClasses.name,
    })
    .from(itemClasses)
    .where(and(eq(itemClasses.runId, runId), eq(itemClasses.locale, locale)))
    .unionAll(
      db
        .select({
          kind: sql<"class" | "quality">`'quality'`,
          id: itemQualities.qualityId,
          name: itemQualities.name,
        })
        .from(itemQualities)
        .where(
          and(eq(itemQualities.runId, runId), eq(itemQualities.locale, locale))
        )
    )
  rows.sort((a, b) => a.id - b.id)
  return {
    classes: rows
      .filter((row) => row.kind === "class")
      .map(({ id, name }) => ({ id, name })),
    qualities: rows
      .filter((row) => row.kind === "quality")
      .map(({ id, name }) => ({ id, name })),
  }
}
