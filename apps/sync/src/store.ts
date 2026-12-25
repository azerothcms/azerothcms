import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from "@workspace/database"
import {
  DEFAULT_LOCALE,
  DEFAULT_PRODUCT,
  type Product,
} from "@workspace/database/products"
import { collect, type Item, type Source } from "./parse.ts"
import { versionOf } from "./wago.ts"

const scope = "product=? AND locale=?"
export async function current(
  conn: PoolConnection,
  product: Product = DEFAULT_PRODUCT
) {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT run_id FROM game_releases WHERE ${scope}`,
    [product, DEFAULT_LOCALE]
  )
  return Number(rows[0]?.run_id ?? 0)
}

export async function locked<T>(
  conn: PoolConnection,
  work: () => Promise<T>,
  product: Product = DEFAULT_PRODUCT
) {
  const [rows] = await conn.query<RowDataPacket[]>(
    "SELECT GET_LOCK(CONCAT(DATABASE(),':',?,':',?),0) AS acquired",
    [product, DEFAULT_LOCALE]
  )
  if (rows[0]?.acquired !== 1) throw new Error("Another sync is running")
  try {
    return await work()
  } finally {
    await conn.query("SELECT RELEASE_LOCK(CONCAT(DATABASE(),':',?,':',?))", [
      product,
      DEFAULT_LOCALE,
    ])
  }
}

async function insertBatch(conn: PoolConnection, id: number, batch: Item[]) {
  const tuples = (columns: number) =>
    batch.map(() => "(" + Array(columns).fill("?").join(",") + ")").join(",")
  await conn.execute(
    "INSERT INTO game_items (run_id,item_id,class_id,subclass_id,icon_file_data_id,quality_id,base_item_level,inventory_type) VALUES " +
      tuples(8),
    batch.flatMap((i) => [
      id,
      i.id,
      i.classId,
      i.subclassId,
      i.icon,
      i.quality,
      i.level,
      i.slot,
    ])
  )
  await conn.execute(
    "INSERT INTO game_item_locales (run_id,item_id,locale,name) VALUES " +
      tuples(4),
    batch.flatMap((i) => [id, i.id, DEFAULT_LOCALE, i.name])
  )
}

export async function ingest(
  conn: PoolConnection,
  version: string,
  source: Source,
  minRows: number,
  product: Product = DEFAULT_PRODUCT
) {
  versionOf(version)
  // Only the lock owner can be loading this product and locale. If it died,
  // MySQL rolled back its writes but the initial run record survived.
  await conn.query(
    `UPDATE sync_runs SET status='failed', finished_at=NOW(), error='Interrupted import' WHERE ${scope} AND status IN ('loading','validating')`,
    [product, DEFAULT_LOCALE]
  )
  const [build] = await conn.execute<ResultSetHeader>(
    "INSERT INTO game_builds (product,version) VALUES (?,?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)",
    [product, version]
  )
  const [existing] = await conn.execute<RowDataPacket[]>(
    `SELECT id FROM sync_runs WHERE ${scope} AND build_id=? AND status='ready' ORDER BY id DESC LIMIT 1`,
    [product, DEFAULT_LOCALE, build.insertId]
  )
  if (existing.length)
    return { runId: Number(existing[0]!.id), version, reused: true }
  const [start] = await conn.execute<ResultSetHeader>(
    "INSERT INTO sync_runs (product,locale,build_id) VALUES (?,?,?)",
    [product, DEFAULT_LOCALE, build.insertId]
  )
  const runId = start.insertId
  try {
    const [baseline] = await conn.query<RowDataPacket[]>(
      "SELECT r.matched_rows,b.version FROM game_releases p JOIN sync_runs r ON r.id=p.run_id JOIN game_builds b ON b.id=r.build_id WHERE p.product=? AND p.locale=?",
      [product, DEFAULT_LOCALE]
    )
    // A known older build is not expected to match the current catalog size.
    const active = baseline[0]
    const currentOrNewer =
      active &&
      BigInt(version.split(".")[3]!) >=
        BigInt(versionOf(active.version).split(".")[3]!)
    const threshold = Math.max(
      minRows,
      currentOrNewer ? Math.ceil(Number(active.matched_rows) * 0.95) : 0
    )
    // Keep incomplete batches invisible. Roll back all item writes on parse or validation failure.
    let writing = false
    const stats = await collect(source, async (batch) => {
      if (!writing) {
        await conn.beginTransaction()
        writing = true
      }
      await insertBatch(conn, runId, batch)
    })
    await conn.execute(
      "UPDATE sync_runs SET status='validating',item_rows=?,sparse_rows=?,matched_rows=? WHERE id=?",
      [stats.itemRows, stats.sparseRows, stats.matched, runId]
    )
    if (stats.matched < threshold)
      throw new Error(
        `Only ${stats.matched} matches, expected at least ${threshold}`
      )
    const [counts] = await conn.execute<RowDataPacket[]>(
      "SELECT COUNT(*) AS n FROM game_item_locales WHERE run_id=? AND locale=?",
      [runId, DEFAULT_LOCALE]
    )
    if (Number(counts[0]?.n) !== stats.matched)
      throw new Error("Stored item count mismatch")
    await conn.execute(
      "UPDATE sync_runs SET status='ready',finished_at=NOW() WHERE id=?",
      [runId]
    )
    await conn.commit()
    return { version, runId, ...stats }
  } catch (error) {
    await conn.rollback()
    await conn.execute(
      "UPDATE sync_runs SET status='failed',finished_at=NOW(),error=? WHERE id=? AND status='loading'",
      [message(error), runId]
    )
    throw error
  }
}

export function message(error: unknown) {
  if (!(error instanceof Error)) return "Sync failed"
  return String("code" in error ? error.code : error.message).slice(0, 512)
}

export async function publish(
  conn: PoolConnection,
  runId: number,
  expected: number,
  product: Product = DEFAULT_PRODUCT
) {
  await conn.beginTransaction()
  try {
    const [active] = await conn.query<RowDataPacket[]>(
      `SELECT run_id FROM game_releases WHERE ${scope} FOR UPDATE`,
      [product, DEFAULT_LOCALE]
    )
    if (Number(active[0]?.run_id ?? 0) !== expected)
      throw new Error("Active release changed")
    const [target] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM sync_runs WHERE id=? AND ${scope} AND status='ready' AND matched_rows>0 FOR UPDATE`,
      [runId, product, DEFAULT_LOCALE]
    )
    if (!target.length) throw new Error("Target batch is not ready")
    await conn.execute(
      "INSERT INTO game_releases(product,locale,run_id) VALUES (?,?,?) ON DUPLICATE KEY UPDATE run_id=?",
      [product, DEFAULT_LOCALE, runId, runId]
    )
    await conn.commit()
    return { previous: expected, active: runId }
  } catch (error) {
    await conn.rollback()
    throw error
  }
}
