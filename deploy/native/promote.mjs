import { openDatabase } from "../../packages/database/src/index.ts"
import {
  isProduct,
  DEFAULT_LOCALE as locale,
} from "../../packages/database/src/products.ts"
import {
  locked,
  current,
  ingest,
  candidateRun,
  completeness,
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
        product !== "wowf" ||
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
  const min = 5000
  let { runId } = await ingest(
    conn,
    version,
    (t) => download(t, version),
    min,
    product
  )
  // A legacy active batch must stay untouched until all products validate.
  const [[published]] = await conn.query(
    "SELECT COUNT(*) n FROM game_build_releases WHERE run_id=? AND locale=? AND product=?",
    [runId, locale, product]
  )
  if (runId === active || published.n) {
    const original = runId
    await conn.beginTransaction()
    try {
      const [copy] = await conn.query(
        "INSERT INTO sync_runs(build_id,product,locale,status,finished_at,item_rows,sparse_rows,matched_rows) SELECT build_id,product,locale,status,NOW(),item_rows,sparse_rows,matched_rows FROM sync_runs WHERE id=? AND status='ready'",
        [original]
      )
      if (copy.affectedRows !== 1) throw Error("Missing legacy batch")
      runId = copy.insertId
      await conn.query(
        "INSERT INTO game_items SELECT ?,item_id,class_id,subclass_id,icon_file_data_id,quality_id,base_item_level,inventory_type FROM game_items WHERE run_id=?",
        [runId, original]
      )
      await conn.query(
        "INSERT INTO game_item_locales SELECT ?,locale,item_id,name FROM game_item_locales WHERE run_id=?",
        [runId, original]
      )
      await conn.commit()
    } catch (error) {
      await conn.rollback()
      throw error
    }
  }
  await syncLabels(conn, download, product, runId)
  await syncDetails(
    conn,
    (v) => streamDownload("ItemSparse", v),
    product,
    runId
  )
  return runId
}

export async function verifyCatalog(conn, entries) {
  for (const { product, version } of entries) {
    const [rows] = await conn.query(
      `
      SELECT r.id,r.matched_rows,
        (SELECT COUNT(*) FROM game_item_inventory_types WHERE run_id=r.id AND locale=r.locale) slots,
        (SELECT COUNT(*) FROM game_item_bind_types WHERE run_id=r.id AND locale=r.locale) binds
      FROM game_releases p JOIN sync_runs r ON p.run_id=r.id AND p.product=r.product AND p.locale=r.locale JOIN game_build_releases h ON h.run_id=r.id AND h.product=r.product AND h.locale=r.locale AND h.build_id=r.build_id
      JOIN game_builds b ON b.id=r.build_id AND b.product=r.product
      WHERE p.product=? AND p.locale=? AND b.version=? AND r.status='ready'`,
      [product, locale, version]
    )
    const row = rows[0]
    if (!row || row.slots !== 28 || row.binds !== 4 || !row.matched_rows)
      throw Error("Catalog mismatch: " + product)
    const full = await completeness(conn, row.id, row.matched_rows)
    if (!full.base || !full.details || !full.labels)
      throw Error("Incomplete release")
    const fields = Array.from({ length: 5 }, (_, i) => [
      "min_damage_" + i,
      "max_damage_" + i,
    ]).flat()
    const [[data]] = await conn.query(
      `SELECT COUNT(*) n,COUNT(bonding) bonds,COUNT(damage_type) types,
      COUNT(COALESCE(${fields.join(",")})) ranges_present
      FROM game_item_details WHERE run_id=? AND locale=?`,
      [row.id, locale]
    )
    if (
      data.n !== row.matched_rows ||
      !data.bonds ||
      !data.types ||
      data.ranges_present !== 0
    )
      throw Error("Combat mismatch: " + product)
  }
}

export async function promote(conn, entries, beforeCommit = async () => {}) {
  async function next(i) {
    if (i < entries.length)
      return locked(conn, () => next(i + 1), entries[i].product)
    const candidates = []
    for (const entry of entries) {
      const previous = await current(conn, entry.product)
      const run = await stage(conn, entry)
      const candidate = await candidateRun(conn, entry.product, run)
      if (!candidate || candidate.version !== entry.version)
        throw Error("Unexpected candidate version")
      const status = await completeness(conn, run, candidate.matchedRows)
      if (!status.base || !status.details || !status.labels)
        throw Error("Incomplete candidate")
      candidates.push({ ...entry, previous, run, build: candidate.buildId })
    }
    await beforeCommit()
    await conn.beginTransaction()
    try {
      for (const { product, previous, run, build, version } of candidates) {
        const [rows] = await conn.query(
          "SELECT run_id FROM game_releases WHERE product=? AND locale=? FOR UPDATE",
          [product, locale]
        )
        if ((rows[0]?.run_id ?? 0) !== previous)
          throw Error("Active release changed")
        const target = await candidateRun(conn, product, run, true)
        if (!target || target.buildId !== build || target.version !== version)
          throw Error("Candidate changed")
        const status = await completeness(conn, run, target.matchedRows)
        if (!status.base || !status.details || !status.labels)
          throw Error("Incomplete candidate")
        await conn.query(
          "INSERT INTO game_build_releases(product,locale,build_id,run_id) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE run_id=?",
          [product, locale, build, run, run]
        )
        if (previous === run) continue
        await conn.query(
          "INSERT INTO game_releases(product,locale,run_id) VALUES (?,?,?) ON DUPLICATE KEY UPDATE run_id=?",
          [product, locale, run, run]
        )
      }
      await verifyCatalog(conn, entries)
      await conn.commit()
      return candidates.filter((c) => c.previous !== c.run)
    } catch (error) {
      await conn.rollback()
      throw error
    }
  }
  return next(0)
}

export async function verifyCurrent(conn) {
  const runId = await current(conn, "wowf")
  const candidate = runId && (await candidateRun(conn, "wowf", runId))
  if (!candidate) throw Error("No ready wowf release")
  const { version, buildId } = candidate
  await verifyCatalog(conn, [{ product: "wowf", version }])
  if ((await current(conn, "wowf")) !== runId)
    throw Error("Default changed during verification")
  return { runId, buildId, version }
}

async function release(conn, mode, confirm) {
  return locked(
    conn,
    async () => {
      const id = await current(conn, "wowf")
      if (mode === "wowf:1.60.1.71619:12" && id === 12) {
        const baseline = await candidateRun(conn, "wowf", id)
        if (baseline?.version === "1.60.1.71619") {
          await promote(conn, plan([mode]), confirm)
          return verifyCurrent(conn)
        }
      }
      const prior = await verifyCurrent(conn)
      if (mode === "verify-current") return prior
      await confirm()
      const after = await verifyCurrent(conn)
      if (
        after.runId !== prior.runId ||
        after.buildId !== prior.buildId ||
        after.version !== prior.version
      )
        throw Error("Default changed during application release")
      return after
    },
    "wowf"
  )
}

async function main() {
  const [mode, ...extra] = process.argv.slice(2)
  if (
    extra.length ||
    !["wowf:1.60.1.71619:12", "preserve-current", "verify-current"].includes(
      mode
    )
  )
    throw Error("Invalid release mode")
  const { pool } = openDatabase()
  try {
    const conn = await pool.getConnection()
    try {
      console.log = console.error
      const active = await release(conn, mode, async () => {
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
      console.error("Verified current wowf build", active)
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
