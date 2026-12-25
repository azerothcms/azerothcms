import "server-only"

import {
  findPublishedRelease,
  openDatabase,
  searchReleaseItems,
} from "@workspace/database"

let database: ReturnType<typeof openDatabase> | undefined

function getDb() {
  database ??= openDatabase()
  return database.db
}

export async function getRelease() {
  try {
    const release = await findPublishedRelease(getDb(), "wow", "zhCN")
    return release
      ? { status: "ready" as const, release }
      : { status: "not-ready" as const }
  } catch {
    console.error("AzerothCMS: published release unavailable")
    return { status: "unavailable" as const }
  }
}

export async function searchItems(query: string) {
  const result = await getRelease()
  if (result.status !== "ready") return result
  try {
    const items = await searchReleaseItems(
      getDb(),
      result.release.runId,
      result.release.locale,
      query
    )
    return { ...result, items: items.slice(0, 20), hasMore: items.length > 20 }
  } catch {
    console.error("AzerothCMS: item search unavailable")
    return { status: "unavailable" as const }
  }
}
