import { getBuild, getReleases, type PublishedRelease } from "@/lib/game-data"
import { parseItemList } from "@/lib/item-query"

export function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  })
}

export function error(
  status: number,
  code: string,
  message: string,
  field?: string
) {
  return json({ error: { code, field, message } }, status)
}

export function unavailable() {
  return error(503, "SERVICE_UNAVAILABLE", "游戏数据暂不可用，请稍后重试。")
}

export function releaseMetadata(release: PublishedRelease) {
  return {
    product: release.product,
    locale: release.locale,
    version: release.version,
    runId: String(release.runId),
  }
}

// Keep duplicate query parameters visible to the shared strict parser.
export async function catalogRequest(request: Request) {
  const search = new URL(request.url).searchParams
  const params = Object.fromEntries(
    Array.from(search.keys(), (key) => {
      const values = search.getAll(key)
      return [key, values.length === 1 ? values[0] : values]
    })
  )
  const input = parseItemList(params)
  if (!input.valid)
    return {
      response: error(400, "INVALID_ARGUMENT", input.reason, input.field),
    } as const
  let release: PublishedRelease | undefined
  if (input.build !== undefined) {
    const selected = await getBuild(input.product, input.build)
    if (selected.status === "unavailable")
      return { response: unavailable() } as const
    if (selected.status === "ambiguous")
      return {
        response: error(
          400,
          "INVALID_ARGUMENT",
          "短 Build 编号不唯一，请指定完整版本。",
          "build"
        ),
      } as const
    if (selected.status !== "ready")
      return {
        response: error(
          404,
          "BUILD_NOT_PUBLISHED",
          "该 Build 未正式发布。",
          "build"
        ),
      } as const
    release = selected.release
  } else {
    const catalog = await getReleases()
    if (catalog.status === "unavailable")
      return { response: unavailable() } as const
    release = catalog.releases.find((row) => row.product === input.product)
  }
  if (!release)
    return {
      response: error(503, "DATA_NOT_READY", "所选游戏版本暂无已发布数据。"),
    } as const
  if (input.runId !== undefined && input.runId !== String(release.runId))
    return {
      response: error(
        409,
        "VERSION_CHANGED",
        "游戏数据版本已更新，请重新查询。",
        "runId"
      ),
    } as const
  return { input, release } as const
}
