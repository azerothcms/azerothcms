import { openDatabase } from "../../packages/database/src/index.ts"
import {
  isProduct,
  DEFAULT_LOCALE as locale,
} from "../../packages/database/src/products.ts"
import {
  locked,
  current,
  ingest,
  syncLabels,
  syncDetails,
} from "../../apps/sync/src/store.ts"
import {
  validateBuild,
  versionOf,
  download,
  streamDownload,
} from "../../apps/sync/src/wago.ts"

export function plan(args) {
  const seen = new Set()
  return args
    .map((arg) => {
      const [product, version, id, ...extra] = arg.split(":")
      if (
        !isProduct(product) ||
        seen.has(product) ||
        extra.length ||
        !/^(0|[1-9]\d{0,9})$/.test(id) ||
        Number(id) > 4294967295
      )
        throw Error("Expected unique product:version:previousRun")
      seen.add(product)
      return { product, version: versionOf(version), previous: Number(id) }
    })
    .sort((a, b) => a.product.localeCompare(b.product, "en"))
}

async function stage(conn, { product, version, previous }) {
  const active = await current(conn, product)
  const [rows] = await conn.query(
    "SELECT r.id FROM sync_runs r JOIN game_builds b ON r.build_id=b.id AND r.product=b.product WHERE r.id=? AND r.product=? AND r.locale=? AND b.version=? AND r.status='ready'",
    [active, product, locale, version]
  )
  if (rows.length) {
    const [[state]] = await conn.query(
      "SELECT (SELECT COUNT(*) FROM game_item_inventory_types WHERE run_id=?) slots,(SELECT COUNT(*) FROM game_item_bind_types WHERE run_id=?) binds,(SELECT COUNT(*) FROM game_item_details WHERE run_id=?) details,(SELECT matched_rows FROM sync_runs WHERE id=?) expected",
      [active, active, active, active]
    )
    if (
      state.slots &&
      state.binds &&
      state.details &&
      state.details === state.expected
    )
      return active
  }
  if (!rows.length && active !== previous)
    throw Error("Unexpected current run for " + product)
  await validateBuild(version, product)
  const min =
    product === "wow" ? 100000 : product === "wow_classic" ? 20000 : 5000
  let { runId } = await ingest(
    conn,
    version,
    (t) => download(t, version),
    min,
    product
  )
  // A legacy active batch must stay untouched until all products validate.
  if (runId === active) {
    await conn.beginTransaction()
    try {
      const [copy] = await conn.query(
        "INSERT INTO sync_runs(build_id,product,locale,status,finished_at,item_rows,sparse_rows,matched_rows) SELECT build_id,product,locale,status,NOW(),item_rows,sparse_rows,matched_rows FROM sync_runs WHERE id=? AND status='ready'",
        [active]
      )
      if (copy.affectedRows !== 1) throw Error("Missing legacy batch")
      runId = copy.insertId
      await conn.query(
        "INSERT INTO game_items SELECT ?,item_id,class_id,subclass_id,icon_file_data_id,quality_id,base_item_level,inventory_type FROM game_items WHERE run_id=?",
        [runId, active]
      )
      await conn.query(
        "INSERT INTO game_item_locales SELECT ?,locale,item_id,name FROM game_item_locales WHERE run_id=?",
        [runId, active]
      )
      await conn.commit()
    } catch (error) {
      await conn.rollback()
      throw error
    }
  }
  // Only this connection sees the candidate. Nested GET_LOCK is recursive in MySQL.
  await conn.query(
    "CREATE TEMPORARY TABLE game_releases (product varchar(32),locale varchar(8),run_id int unsigned,PRIMARY KEY(product,locale)) ENGINE=InnoDB"
  )
  try {
    await conn.query("INSERT INTO game_releases VALUES (?,?,?)", [
      product,
      locale,
      runId,
    ])
    await syncLabels(conn, download, product)
    await syncDetails(conn, (v) => streamDownload("ItemSparse", v), product)
  } finally {
    await conn.query("DROP TEMPORARY TABLE game_releases")
  }
  return runId
}

export async function verifyCatalog(conn, entries) {
  for (const { product, version } of entries) {
    const [rows] = await conn.query(
      `
      SELECT r.id,r.matched_rows,
        (SELECT COUNT(*) FROM game_item_inventory_types WHERE run_id=r.id AND locale=r.locale) slots,
        (SELECT COUNT(*) FROM game_item_bind_types WHERE run_id=r.id AND locale=r.locale) binds
      FROM game_releases p JOIN sync_runs r ON p.run_id=r.id AND p.product=r.product AND p.locale=r.locale
      JOIN game_builds b ON b.id=r.build_id AND b.product=r.product
      WHERE p.product=? AND p.locale=? AND b.version=? AND r.status='ready'`,
      [product, locale, version]
    )
    const row = rows[0]
    if (!row || row.slots !== 28 || row.binds !== 4 || !row.matched_rows)
      throw Error("Catalog mismatch: " + product)
    const fields = Array.from({ length: 5 }, (_, i) => [
      "min_damage_" + i,
      "max_damage_" + i,
    ]).flat()
    const [[data]] = await conn.query(
      `SELECT COUNT(*) n,COUNT(bonding) bonds,COUNT(damage_type) types,
      COUNT(COALESCE(${fields.join(",")})) ranges_present,
      COUNT(CASE WHEN ${fields.map((f) => f + " IS NOT NULL").join(" AND ")} THEN 1 END) complete_ranges
      FROM game_item_details WHERE run_id=? AND locale=?`,
      [row.id, locale]
    )
    const direct = product !== "wow" && product !== "wowf"
    if (
      data.n !== row.matched_rows ||
      !data.bonds ||
      !data.types ||
      (direct ? !data.complete_ranges : data.ranges_present !== 0)
    )
      throw Error("Combat mismatch: " + product)
  }
}

export async function promote(conn, entries, beforeCommit = async () => {}) {
  async function next(i) {
    if (i < entries.length)
      return locked(conn, () => next(i + 1), entries[i].product)
    const changes = []
    for (const entry of entries) {
      const previous = await current(conn, entry.product)
      const run = await stage(conn, entry)
      if (run !== (await current(conn, entry.product)))
        changes.push({ ...entry, previous, run })
    }
    await beforeCommit()
    await conn.beginTransaction()
    try {
      for (const { product, previous, run } of changes) {
        const [rows] = await conn.query(
          "SELECT run_id FROM game_releases WHERE product=? AND locale=? FOR UPDATE",
          [product, locale]
        )
        if ((rows[0]?.run_id ?? 0) !== previous)
          throw Error("Active release changed")
        await conn.query(
          "INSERT INTO game_releases(product,locale,run_id) VALUES (?,?,?) ON DUPLICATE KEY UPDATE run_id=?",
          [product, locale, run, run]
        )
      }
      await verifyCatalog(conn, entries)
      await conn.commit()
      return changes
    } catch (error) {
      await conn.rollback()
      throw error
    }
  }
  return next(0)
}

async function main() {
  const entries = plan(process.argv.slice(2))
  if (entries.length !== 6) throw Error("Expected six products")
  if (process.env.PLAN_ONLY === "1") return
  const { pool } = openDatabase()
  try {
    const conn = await pool.getConnection()
    try {
      console.log = console.error
      const changes = await promote(conn, entries, async () => {
        process.stdout.write("READY\n")
        const { createInterface } = await import("node:readline")
        const input = createInterface({ input: process.stdin })
        try {
          for await (const line of input) {
            if (line === "COMMIT") return
            break
          }
          throw Error("Activation not confirmed")
        } finally {
          input.close()
          process.stdin.pause()
        }
      })
      await verifyCatalog(conn, entries)
      console.error("Verified all six product builds and combat data", changes)
    } finally {
      conn.destroy()
    }
  } finally {
    await pool.end()
  }
}
if (import.meta.main)
  main().catch((error) => {
    console.error("Promotion failed", error.code ?? error.name)
    process.exitCode = 1
  })
