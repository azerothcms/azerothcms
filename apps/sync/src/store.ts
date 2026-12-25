import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from "@workspace/database"
import {
  DEFAULT_LOCALE,
  DEFAULT_PRODUCT,
  isProduct,
  type Product,
} from "@workspace/database/products"
import { collect, type Item, type Source } from "./parse.ts"
import { collectLabels, type LabelSource } from "./labels.ts"
import {
  collectDetails,
  detailFields,
  detailRow,
  validateDetailHeaders,
  type DetailSource,
  type DetailRow,
} from "./details.ts"
import { compareBuilds, versionOf, type LabelTable } from "./wago.ts"

const scope = "product=? AND locale=?"
export async function current(
  conn: PoolConnection,
  product: Product = DEFAULT_PRODUCT
) {
  if (!isProduct(product)) throw new Error("Unsupported product")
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
  if (!isProduct(product)) throw new Error("Unsupported product")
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

async function insertDetails(
  conn: PoolConnection,
  runId: number,
  rows: DetailRow[]
) {
  for (let offset = 0; offset < rows.length; offset += 250) {
    const values = rows
      .slice(offset, offset + 250)
      .map((row) => [
        runId,
        DEFAULT_LOCALE,
        row.id,
        row.requiredLevel,
        row.stackable,
        row.maxCount,
        row.buyPrice,
        row.sellPrice,
        row.vendorStackCount,
        row.maxDurability,
        row.itemDelay,
        row.description,
        row.bonding,
        row.damageType,
        ...row.minDamage,
        ...row.maxDamage,
      ])
    if (values.length)
      await conn.execute(
        "INSERT INTO game_item_details(run_id,locale,item_id,required_level,stackable,max_count,buy_price,sell_price,vendor_stack_count,max_durability,item_delay,description,bonding,damage_type,min_damage_0,min_damage_1,min_damage_2,min_damage_3,min_damage_4,max_damage_0,max_damage_1,max_damage_2,max_damage_3,max_damage_4) VALUES " +
          values
            .map((row) => "(" + row.map(() => "?").join(",") + ")")
            .join(","),
        values.flat()
      )
  }
}

export async function ingest(
  conn: PoolConnection,
  version: string,
  source: Source,
  minRows: number,
  product: Product = DEFAULT_PRODUCT,
  historical = false,
  guard?: () => Promise<void>
) {
  if (!isProduct(product)) throw new Error("Unsupported product")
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
      !historical && currentOrNewer
        ? Math.ceil(Number(active.matched_rows) * 0.95)
        : 0
    )
    // Keep incomplete batches invisible. Roll back all item writes on parse or validation failure.
    let writing = false
    const pending = new Map<number, DetailRow>()
    const stats = await collect(
      source,
      async (batch) => {
        await guard?.()
        if (!writing) {
          await conn.beginTransaction()
          writing = true
        }
        await insertBatch(conn, runId, batch)
        if (historical) {
          await insertDetails(
            conn,
            runId,
            batch.map((item) => pending.get(item.id)!)
          )
          pending.clear()
        }
      },
      historical
        ? {
            fields: detailFields,
            validateHeaders: validateDetailHeaders,
            row: (row, id, matched) => {
              const d = detailRow(row, id)
              if (matched) pending.set(id, d)
            },
          }
        : undefined
    )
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
    await guard?.()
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
  if (!isProduct(product)) throw new Error("Unsupported product")
  await conn.beginTransaction()
  try {
    const [active] = await conn.query<RowDataPacket[]>(
      `SELECT run_id FROM game_releases WHERE ${scope} FOR UPDATE`,
      [product, DEFAULT_LOCALE]
    )
    if (Number(active[0]?.run_id ?? 0) !== expected)
      throw new Error("Active release changed")
    const [target] = await conn.execute<RowDataPacket[]>(
      `SELECT id,build_id FROM sync_runs WHERE id=? AND ${scope} AND status='ready' AND matched_rows>0 FOR UPDATE`,
      [runId, product, DEFAULT_LOCALE]
    )
    if (!target.length) throw new Error("Target batch is not ready")
    await conn.execute(
      "INSERT INTO game_releases(product,locale,run_id) VALUES (?,?,?) ON DUPLICATE KEY UPDATE run_id=?",
      [product, DEFAULT_LOCALE, runId, runId]
    )
    const run = await candidateRun(conn, product, runId, true)
    if (!run) throw new Error("Target batch changed")
    const complete = await completeness(conn, runId, run.matchedRows)
    if (complete.base && complete.labels && complete.details)
      await indexBuild(conn, product, run.buildId, runId)
    await conn.commit()
    return { previous: expected, active: runId }
  } catch (error) {
    await conn.rollback()
    throw error
  }
}

async function indexBuild(
  conn: PoolConnection,
  product: Product,
  buildId: number,
  runId: number
) {
  await conn.execute(
    "INSERT INTO game_build_releases(product,locale,build_id,run_id) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE run_id=?",
    [product, DEFAULT_LOCALE, buildId, runId, runId]
  )
}

export async function candidateRun(
  conn: PoolConnection,
  product: Product,
  runId: number,
  forUpdate = false
) {
  const [rows] = await conn.execute<RowDataPacket[]>(
    "SELECT r.id AS run_id,r.build_id,b.version,r.item_rows,r.sparse_rows,r.matched_rows FROM sync_runs r JOIN game_builds b ON b.id=r.build_id AND b.product=r.product WHERE r.id=? AND r.product=? AND r.locale=? AND r.status='ready'" +
      (forUpdate ? " FOR UPDATE" : ""),
    [runId, product, DEFAULT_LOCALE]
  )
  const row = rows[0]
  return row
    ? {
        runId: Number(row.run_id),
        buildId: Number(row.build_id),
        itemRows: Number(row.item_rows),
        version: versionOf(row.version),
        sparseRows: Number(row.sparse_rows),
        matchedRows: Number(row.matched_rows),
      }
    : undefined
}

export async function completeness(
  conn: PoolConnection,
  runId: number,
  matched: number
) {
  const [rows] = await conn.query<RowDataPacket[]>(
    "SELECT (SELECT COUNT(*) FROM game_items WHERE run_id=?) AS items,(SELECT COUNT(*) FROM game_item_locales WHERE run_id=? AND locale=?) AS locales,(SELECT COUNT(*) FROM game_item_details WHERE run_id=? AND locale=?) AS details,(SELECT COUNT(*) FROM game_item_classes WHERE run_id=? AND locale=?) AS classes,(SELECT COUNT(*) FROM game_item_subclasses WHERE run_id=? AND locale=?) AS subclasses,(SELECT COUNT(*) FROM game_item_qualities WHERE run_id=? AND locale=?) AS qualities,(SELECT COUNT(*) FROM game_item_inventory_types WHERE run_id=? AND locale=?) AS inventoryTypes,(SELECT COUNT(*) FROM game_item_bind_types WHERE run_id=? AND locale=?) AS binds",
    [runId, ...Array.from({ length: 7 }, () => [runId, DEFAULT_LOCALE]).flat()]
  )
  const p = rows[0]!
  return {
    base:
      Number(p.items) === matched &&
      Number(p.locales) === matched &&
      matched > 0,
    details: Number(p.details) === matched && matched > 0,
    labels:
      Number(p.classes) > 0 &&
      Number(p.subclasses) > 0 &&
      Number(p.qualities) === 9 &&
      Number(p.inventoryTypes) === 28 &&
      Number(p.binds) === 4,
  }
}

async function indexIfCurrentComplete(
  conn: PoolConnection,
  product: Product,
  runId: number
) {
  const [rows] = await conn.query<RowDataPacket[]>(
    "SELECT run_id FROM game_releases WHERE product=? AND locale=? FOR UPDATE",
    [product, DEFAULT_LOCALE]
  )
  if (Number(rows[0]?.run_id) !== runId) return
  const run = await candidateRun(conn, product, runId, true)
  if (!run) return
  const status = await completeness(conn, runId, run.matchedRows)
  if (status.base && status.details && status.labels)
    await indexBuild(conn, product, run.buildId, runId)
}

export async function publishHistorical(
  conn: PoolConnection,
  runId: number,
  product: Product,
  guard?: () => Promise<void>,
  followLatest?: string
) {
  await conn.beginTransaction()
  try {
    const run = await candidateRun(conn, product, runId, true)
    if (!run) throw new Error("Historical batch is not ready")
    const status = await completeness(conn, runId, run.matchedRows)
    if (!status.base || !status.labels || !status.details)
      throw new Error("Historical batch incomplete")
    let advance:
      | {
          previousRunId: number
          previousVersion: string
          activeRunId: number
          activeVersion: string
          defaultAdvanced: boolean
        }
      | undefined
    if (followLatest !== undefined) {
      if (run.version !== followLatest)
        throw new Error("Unexpected latest target")
      const active = await publishedRun(conn, product, true)
      if (!active)
        throw new Error("No verified current release for latest promotion")
      const newer = compareBuilds(run.version, active.version) > 0
      if (
        newer &&
        run.matchedRows < Math.max(5000, Math.ceil(active.matchedRows * 0.95))
      )
        throw new Error(
          "Latest candidate below automatic publication threshold"
        )
      advance = {
        previousRunId: active.runId,
        previousVersion: active.version,
        activeRunId: newer ? run.runId : active.runId,
        activeVersion: newer ? run.version : active.version,
        defaultAdvanced: newer,
      }
    }
    await guard?.()
    await indexBuild(conn, product, run.buildId, runId)
    if (advance?.defaultAdvanced) {
      const [changed] = await conn.execute<ResultSetHeader>(
        "UPDATE game_releases SET run_id=? WHERE product=? AND locale=? AND run_id=?",
        [runId, product, DEFAULT_LOCALE, advance.previousRunId]
      )
      if (changed.affectedRows !== 1) throw new Error("Active release changed")
    }
    await guard?.()
    await conn.commit()
    return { ...run, ...advance }
  } catch (e) {
    await conn.rollback()
    throw e
  }
}

async function publishedRun(
  conn: PoolConnection,
  product: Product,
  forUpdate = false
) {
  const [rows] = await conn.execute<RowDataPacket[]>(
    "SELECT p.run_id,b.version,r.sparse_rows,r.matched_rows FROM game_releases p JOIN sync_runs r ON r.id=p.run_id AND r.product=p.product AND r.locale=p.locale JOIN game_builds b ON b.id=r.build_id AND b.product=p.product WHERE p.product=? AND p.locale=? AND r.status='ready'" +
      (forUpdate ? " FOR UPDATE" : ""),
    [product, DEFAULT_LOCALE]
  )
  const row = rows[0]
  return row
    ? {
        runId: Number(row.run_id),
        version: versionOf(row.version),
        sparseRows: Number(row.sparse_rows),
        matchedRows: Number(row.matched_rows),
      }
    : undefined
}

// Refresh only the dictionary sidecar for a published immutable item run.
// Downloads and parsing finish before the transaction; a failed refresh keeps
// all five previous dictionaries intact and never changes a release pointer.
export async function syncLabels(
  conn: PoolConnection,
  source: (table: LabelTable, version: string) => ReturnType<LabelSource>,
  product: Product = DEFAULT_PRODUCT,
  runId?: number,
  guard?: () => Promise<void>
) {
  const resolve = (forUpdate = false) =>
    runId === undefined
      ? publishedRun(conn, product, forUpdate)
      : candidateRun(conn, product, runId, forUpdate)
  return locked(
    conn,
    async () => {
      const release = await resolve()
      if (!release) throw new Error("No ready published release")
      const labels = await collectLabels((table) =>
        source(table, release.version)
      )
      await guard?.()
      await conn.beginTransaction()
      try {
        const active = await resolve(true)
        if (
          !active ||
          active.runId !== release.runId ||
          active.version !== release.version
        )
          throw new Error("Active release changed during label sync")
        const scope = [release.runId, DEFAULT_LOCALE]
        const groups = [
          {
            table: "game_item_classes",
            columns: "class_id,name",
            rows: labels.classes.map((row) => [row.classId, row.name]),
          },
          {
            table: "game_item_subclasses",
            columns: "class_id,subclass_id,name",
            rows: labels.subclasses.map((row) => [
              row.classId,
              row.subclassId,
              row.name,
            ]),
          },
          {
            table: "game_item_qualities",
            columns: "quality_id,name",
            rows: labels.qualities.map((row) => [row.qualityId, row.name]),
          },
          {
            table: "game_item_inventory_types",
            columns: "inventory_type,name",
            rows: labels.inventoryTypes.map((row) => [
              row.inventoryType,
              row.name,
            ]),
          },
          {
            table: "game_item_bind_types",
            columns: "bonding,name",
            rows: labels.bindTypes.map((row) => [row.bonding, row.name]),
          },
        ]
        for (const { table, columns, rows } of groups) {
          await guard?.()
          await conn.execute(
            `DELETE FROM ${table} WHERE run_id=? AND locale=?`,
            scope
          )
          for (let offset = 0; offset < rows.length; offset += 1000) {
            const batch = rows
              .slice(offset, offset + 1000)
              .map((row) => [...scope, ...row])
            const placeholders = batch
              .map((row) => "(" + row.map(() => "?").join(",") + ")")
              .join(",")
            await conn.execute(
              `INSERT INTO ${table} (run_id,locale,${columns}) VALUES ${placeholders}`,
              batch.flat()
            )
          }
        }
        await indexIfCurrentComplete(conn, product, release.runId)
        await guard?.()
        await conn.commit()
        return {
          product,
          locale: DEFAULT_LOCALE,
          runId: release.runId,
          version: release.version,
          classes: labels.classes.length,
          subclasses: labels.subclasses.length,
          qualities: labels.qualities.length,
          inventoryTypes: labels.inventoryTypes.length,
          bindTypes: labels.bindTypes.length,
        }
      } catch (error) {
        await conn.rollback()
        throw error
      }
    },
    product
  )
}

export async function syncDetails(
  conn: PoolConnection,
  source: (version: string) => DetailSource,
  product: Product = DEFAULT_PRODUCT,
  runId?: number,
  guard?: () => Promise<void>
) {
  const resolve = (forUpdate = false) =>
    runId === undefined
      ? publishedRun(conn, product, forUpdate)
      : candidateRun(conn, product, runId, forUpdate)
  return locked(
    conn,
    async () => {
      const release = await resolve()
      if (
        !release ||
        !release.matchedRows ||
        release.matchedRows > release.sparseRows
      )
        throw new Error("No ready published release for details")
      const { runId, version, sparseRows, matchedRows } = release
      const sameRelease = (active: Awaited<ReturnType<typeof publishedRun>>) =>
        active?.runId === runId &&
        active.version === version &&
        active.sparseRows === sparseRows &&
        active.matchedRows === matchedRows
      await guard?.()
      await conn.beginTransaction()
      try {
        if (!sameRelease(await resolve(true)))
          throw new Error("Active release changed during detail sync")
        const scope = [runId, DEFAULT_LOCALE]
        const [items] = await conn.execute<RowDataPacket[]>(
          "SELECT COUNT(*) AS n FROM game_items WHERE run_id=?",
          [runId]
        )
        const [locales] = await conn.execute<RowDataPacket[]>(
          "SELECT COUNT(*) AS n FROM game_item_locales WHERE run_id=? AND locale=?",
          scope
        )
        if (
          Number(items[0]?.n) !== matchedRows ||
          Number(locales[0]?.n) !== matchedRows
        )
          throw new Error("Published item count mismatch")
        await conn.execute(
          "DELETE FROM game_item_details WHERE run_id=? AND locale=?",
          scope
        )
        let inserted = 0
        const sourceRows = await collectDetails(
          source(version),
          sparseRows,
          async (batch) => {
            await guard?.()
            const [stored] = await conn.execute<RowDataPacket[]>(
              "SELECT i.item_id,i.quality_id,i.base_item_level,i.inventory_type,l.name FROM game_items i LEFT JOIN game_item_locales l ON l.run_id=i.run_id AND l.item_id=i.item_id AND l.locale=? WHERE i.run_id=? AND i.item_id IN (" +
                batch.map(() => "?").join(",") +
                ")",
              [DEFAULT_LOCALE, runId, ...batch.map((row) => row.id)]
            )
            const existing = new Map(
              stored.map((row) => [Number(row.item_id), row])
            )
            const values = []
            for (const row of batch) {
              const item = existing.get(row.id)
              if (!item) continue // A historical sparse-only / missing-name row was not imported.
              if (
                !row.name ||
                item.name !== row.name ||
                item.quality_id !== row.quality ||
                item.base_item_level !== row.level ||
                item.inventory_type !== row.slot
              )
                throw new Error(
                  "Published item identity changed for ID " + row.id
                )
              values.push([
                ...scope,
                row.id,
                row.requiredLevel,
                row.stackable,
                row.maxCount,
                row.buyPrice,
                row.sellPrice,
                row.vendorStackCount,
                row.maxDurability,
                row.itemDelay,
                row.description,
                row.bonding,
                row.damageType,
                ...row.minDamage,
                ...row.maxDamage,
              ])
            }
            if (values.length) {
              const placeholders = values
                .map((row) => "(" + row.map(() => "?").join(",") + ")")
                .join(",")
              await conn.execute(
                "INSERT INTO game_item_details(run_id,locale,item_id,required_level,stackable,max_count,buy_price,sell_price,vendor_stack_count,max_durability,item_delay,description,bonding,damage_type,min_damage_0,min_damage_1,min_damage_2,min_damage_3,min_damage_4,max_damage_0,max_damage_1,max_damage_2,max_damage_3,max_damage_4) VALUES " +
                  placeholders,
                values.flat()
              )
              inserted += values.length
            }
          }
        )
        if (inserted !== matchedRows)
          throw new Error("Matched item detail count changed")
        const [details] = await conn.execute<RowDataPacket[]>(
          "SELECT COUNT(*) AS n FROM game_item_details WHERE run_id=? AND locale=?",
          scope
        )
        if (Number(details[0]?.n) !== matchedRows)
          throw new Error("Stored item detail count mismatch")
        if (!sameRelease(await resolve(true)))
          throw new Error("Active release changed during detail sync")
        await indexIfCurrentComplete(conn, product, runId)
        await guard?.()
        await conn.commit()
        return {
          product,
          locale: DEFAULT_LOCALE,
          runId,
          version,
          sourceRows,
          matchedRows: inserted,
        }
      } catch (error) {
        await conn.rollback()
        throw error
      }
    },
    product
  )
}
