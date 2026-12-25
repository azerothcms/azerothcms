import { and, asc, eq, sql } from "drizzle-orm"
import type { MySql2Database } from "drizzle-orm/mysql2"
import { builds, itemLocales, items, releases, runs } from "./schema.ts"

// Read the release and its item in one statement so a publish cannot mix batches.
export async function findPublishedItem(
  db: MySql2Database,
  product: string,
  locale: string,
  id: number
) {
  const [row] = await db
    .select({
      version: builds.version,
      runId: runs.id,
      id: items.itemId,
      name: itemLocales.name,
      iconFileDataId: items.iconFileDataId,
      qualityId: items.qualityId,
      baseItemLevel: items.baseItemLevel,
      classId: items.classId,
      subclassId: items.subclassId,
      inventoryType: items.inventoryType,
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
    .where(
      and(
        eq(releases.product, product),
        eq(releases.locale, locale),
        eq(runs.status, "ready"),
        eq(items.itemId, id)
      )
    )
    .limit(1)
  return row
}

// Read the current release once; searches then use this immutable ready batch.
export async function findPublishedRelease(
  db: MySql2Database,
  product: string,
  locale: string
) {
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
        eq(releases.product, product),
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
    .where(and(eq(releases.locale, locale), eq(runs.status, "ready")))
    .orderBy(asc(releases.product))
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
  return db
    .select({
      id: items.itemId,
      name: itemLocales.name,
      iconFileDataId: items.iconFileDataId,
      qualityId: items.qualityId,
      baseItemLevel: items.baseItemLevel,
      classId: items.classId,
    })
    .from(items)
    .leftJoin(
      itemLocales,
      and(
        eq(itemLocales.runId, items.runId),
        eq(itemLocales.itemId, items.itemId),
        eq(itemLocales.locale, locale)
      )
    )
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
  const [row] = await db
    .select({
      id: items.itemId,
      name: itemLocales.name,
      iconFileDataId: items.iconFileDataId,
      qualityId: items.qualityId,
      baseItemLevel: items.baseItemLevel,
      classId: items.classId,
      subclassId: items.subclassId,
      inventoryType: items.inventoryType,
    })
    .from(items)
    .leftJoin(
      itemLocales,
      and(
        eq(itemLocales.runId, items.runId),
        eq(itemLocales.itemId, items.itemId),
        eq(itemLocales.locale, locale)
      )
    )
    .where(and(eq(items.runId, runId), eq(items.itemId, id)))
    .limit(1)
  return row
}
