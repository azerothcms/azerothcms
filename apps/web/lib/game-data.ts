import "server-only"

import {
  listPublishedReleases,
  openDatabase,
  searchReleaseItems,
} from "@workspace/database"
import {
  DEFAULT_LOCALE,
  isProduct,
  type Product,
} from "@workspace/database/products"

let database: ReturnType<typeof openDatabase> | undefined

function getDb() {
  database ??= openDatabase()
  return database.db
}

export type PublishedRelease = Awaited<
  ReturnType<typeof listPublishedReleases>
>[number] & {
  product: Product
}

// Fetch only visible ready releases, then pin the selected immutable run for search.
export async function getReleases() {
  try {
    const rows = await listPublishedReleases(getDb(), DEFAULT_LOCALE)
    const releases: PublishedRelease[] = rows.flatMap((row) =>
      isProduct(row.product) ? [{ ...row, product: row.product }] : []
    )
    return { status: "ready" as const, releases }
  } catch {
    console.error("AzerothCMS: published releases unavailable")
    return { status: "unavailable" as const, releases: [] }
  }
}

export async function searchItems(query: string, release: PublishedRelease) {
  try {
    const items = await searchReleaseItems(
      getDb(),
      release.runId,
      release.locale,
      query
    )
    return {
      status: "ready" as const,
      release,
      items: items.slice(0, 20),
      hasMore: items.length > 20,
    }
  } catch {
    console.error("AzerothCMS: item search unavailable")
    return { status: "unavailable" as const }
  }
}
