import "server-only"

import {
  findReleaseItem,
  listReleaseItemLabelOptions,
  listPublishedReleases,
  openDatabase,
  searchReleaseItems,
  type ItemListOptions,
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

export async function searchItems(
  query: string,
  release: PublishedRelease,
  options: ItemListOptions = {}
) {
  const { page = 1, pageSize = 20 } = options
  try {
    const items = await searchReleaseItems(
      getDb(),
      release.runId,
      release.locale,
      query,
      options
    )
    return {
      status: "ready" as const,
      release,
      items: items.slice(0, pageSize),
      hasMore: items.length > pageSize,
      page,
      pageSize,
    }
  } catch {
    console.error("AzerothCMS: item search unavailable")
    return { status: "unavailable" as const }
  }
}

export async function getItem(id: number, release: PublishedRelease) {
  try {
    const item = await findReleaseItem(
      getDb(),
      release.runId,
      release.locale,
      id
    )
    return { status: "ready" as const, release, item }
  } catch {
    console.error("AzerothCMS: item detail unavailable")
    return { status: "unavailable" as const }
  }
}

export async function getItemLabelOptions(release: PublishedRelease) {
  try {
    return await listReleaseItemLabelOptions(
      getDb(),
      release.runId,
      release.locale
    )
  } catch {
    // Failed or unavailable dictionary options must not change the query scope.
    console.error("AzerothCMS: item label options unavailable")
    return { classes: [], qualities: [] }
  }
}
