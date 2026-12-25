import { createHash } from "node:crypto"
import type {
  PoolConnection,
  RowDataPacket,
  ResultSetHeader,
} from "../src/index.ts"

const keep = "wowf"
const tables = [
  ["game_build_releases", "product,locale,build_id", "direct"],
  ["game_releases", "product,locale", "direct"],
  ["game_item_details", "run_id,locale,item_id", "run"],
  ["game_item_inventory_types", "run_id,locale,inventory_type", "run"],
  ["game_item_bind_types", "run_id,locale,bonding", "run"],
  ["game_item_classes", "run_id,locale,class_id", "run"],
  ["game_item_subclasses", "run_id,locale,class_id,subclass_id", "run"],
  ["game_item_qualities", "run_id,locale,quality_id", "run"],
  ["game_item_locales", "run_id,locale,item_id", "run"],
  ["game_items", "run_id,item_id", "run"],
  ["sync_runs", "id", "direct"],
  ["game_builds", "id", "direct"],
] as const
type Spec = (typeof tables)[number]
function scope([table, , kind]: Spec) {
  return {
    from:
      kind === "run"
        ? table + " t JOIN sync_runs s ON s.id=t.run_id"
        : table + " t",
    product: kind === "run" ? "s.product" : "t.product",
  }
}
async function inventory(conn: PoolConnection) {
  const report: Record<string, Record<string, number>> = Object.create(null)
  for (const spec of tables) {
    const { from, product } = scope(spec)
    const [rows] = await conn.query<RowDataPacket[]>(
      "SELECT BINARY " +
        product +
        " AS product,COUNT(*) AS n FROM " +
        from +
        " GROUP BY BINARY " +
        product
    )
    for (const row of rows) {
      const key = String(row.product)
      report[key] ??= Object.create(null)
      report[key]![spec[0]] = Number(row.n)
    }
  }
  return report
}
async function fingerprint(conn: PoolConnection) {
  const result: Record<string, { rows: number; sha256: string }> = {}
  for (const spec of tables) {
    const { from, product } = scope(spec)
    const keys = spec[1].split(",")
    const ordered = keys.map((k) => "t." + k).join(",")
    let prior: unknown[] | undefined
    let rows = 0
    const hash = createHash("sha256")
    while (true) {
      const condition = prior
        ? " AND (" + ordered + ") > (" + keys.map(() => "?").join(",") + ")"
        : ""
      const [batch] = await conn.query<RowDataPacket[]>(
        "SELECT t.* FROM " +
          from +
          " WHERE BINARY " +
          product +
          " = ?" +
          condition +
          " ORDER BY " +
          ordered +
          " LIMIT 1000",
        [keep, ...(prior ?? [])]
      )
      for (const row of batch) {
        hash.update(JSON.stringify(Object.values(row)) + "\n")
        rows++
      }
      if (batch.length < 1000) break
      prior = keys.map((k) => batch.at(-1)![k])
    }
    result[spec[0]] = { rows, sha256: hash.digest("hex") }
  }
  return result
}
// CLI independently enforces exact application DB name; tests pass an isolated schema.
export async function cleanupNonWowf(
  conn: PoolConnection,
  expectedSchema: string,
  apply: boolean
) {
  const [db] = await conn.query<RowDataPacket[]>("SELECT DATABASE() AS name")
  if (db[0]?.name !== expectedSchema) throw new Error("Wrong cleanup database")
  const locks: string[] = []
  let active = false
  try {
    const [scopes] = await conn.query<RowDataPacket[]>(
      "SELECT DISTINCT product,locale FROM sync_runs UNION SELECT 'wowf','zhCN'"
    )
    for (const row of scopes) {
      const lock = expectedSchema + ":" + row.product + ":" + row.locale
      const [got] = await conn.query<RowDataPacket[]>(
        "SELECT GET_LOCK(?,0) AS acquired",
        [lock]
      )
      if (got[0]?.acquired !== 1)
        throw new Error("Sync lock busy; stop synchronization before cleanup")
      locks.push(lock)
    }
    await conn.query("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE")
    await conn.beginTransaction()
    active = true
    const before = await inventory(conn)
    if (!apply) {
      await conn.rollback()
      active = false
      return { applied: false, before }
    }
    if (!before.wowf?.game_releases || !before.wowf?.game_items)
      throw new Error("No retained wowf release/items; refusing cleanup")
    const retained = await fingerprint(conn)
    const deleted: Record<string, number> = {}
    for (const spec of tables) {
      const { from, product } = scope(spec)
      const [res] = await conn.query<ResultSetHeader>(
        "DELETE t FROM " + from + " WHERE BINARY " + product + " <> ?",
        [keep]
      )
      const expected = Object.entries(before)
        .filter(([p]) => p !== keep)
        .reduce((n, [, counts]) => n + (counts[spec[0]] ?? 0), 0)
      if (res.affectedRows !== expected)
        throw new Error("Unexpected delete count " + spec[0])
      deleted[spec[0]] = res.affectedRows
    }
    const after = await inventory(conn)
    if (Object.keys(after).some((p) => p !== keep))
      throw new Error("Non-wowf rows remain")
    if (JSON.stringify(await fingerprint(conn)) !== JSON.stringify(retained))
      throw new Error("Retained wowf data changed")
    await conn.commit()
    active = false
    return { applied: true, before, after, deleted, retained }
  } finally {
    if (active) await conn.rollback()
    for (const lock of locks.reverse())
      await conn.query("SELECT RELEASE_LOCK(?)", [lock])
  }
}
