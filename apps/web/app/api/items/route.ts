import { searchItems } from "@/lib/game-data"
import { catalogRequest, json, releaseMetadata, unavailable } from "./shared"

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const catalog = await catalogRequest(request)
  if (catalog.response) return catalog.response
  const { input, release } = catalog
  const result = await searchItems(input.query, release, input)
  if (result.status !== "ready") return unavailable()
  return json({
    ...releaseMetadata(release),
    page: result.page,
    pageSize: result.pageSize,
    hasMore: result.hasMore,
    items: result.items,
  })
}
