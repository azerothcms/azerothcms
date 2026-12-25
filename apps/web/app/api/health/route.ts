import { DEFAULT_PRODUCT } from "@workspace/database/products"
import { getReleases } from "@/lib/game-data"

export const dynamic = "force-dynamic"

export async function GET() {
  const catalog = await getReleases()
  const status =
    catalog.status === "unavailable"
      ? "unavailable"
      : catalog.releases.some((release) => release.product === DEFAULT_PRODUCT)
        ? "ok"
        : "not-ready"

  return Response.json(
    { status },
    {
      status: status === "ok" ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    }
  )
}
