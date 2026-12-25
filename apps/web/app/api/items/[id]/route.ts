import { getItem } from "@/lib/game-data"
import { parseItemId } from "@/lib/item-query"
import {
  catalogRequest,
  error,
  json,
  releaseMetadata,
  unavailable,
} from "../shared"

export const dynamic = "force-dynamic"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const id = parseItemId((await params).id)
  if (id === undefined)
    return error(400, "INVALID_ARGUMENT", "物品 ID 无效。", "id")
  const catalog = await catalogRequest(request)
  if (catalog.response) return catalog.response
  const result = await getItem(id, catalog.release)
  if (result.status !== "ready") return unavailable()
  if (!result.item)
    return error(404, "ITEM_NOT_FOUND", "所选版本中未找到该物品。", "id")
  return json({ ...releaseMetadata(catalog.release), item: result.item })
}
