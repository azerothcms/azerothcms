import { and, eq } from "drizzle-orm"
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
