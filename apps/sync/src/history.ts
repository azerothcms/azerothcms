import { statfs } from "node:fs/promises"
import { performance } from "node:perf_hooks"
import type { PoolConnection, RowDataPacket } from "@workspace/database"
import { DEFAULT_LOCALE, type Product } from "@workspace/database/products"
import {
  candidateRun,
  current,
  completeness,
  ingest,
  locked,
  message,
  publishHistorical,
  syncDetails,
  syncLabels,
} from "./store.ts"
import {
  listBuilds,
  latest,
  compareBuilds,
  streamDownload,
  WagoRateLimit,
  type Table,
} from "./wago.ts"

const GiB = 1024 ** 3
const MiB = 1024 ** 2
// Fresh pre-clean six-product catalog measured ~432 allocated bytes/item.
// Use 512 as a conservative floor, never rely on previously freed extents.
const baselineBytesPerItem = 512
export function historyReserveBytes(
  largestPublishedItems: number,
  observedBytesPerItem = baselineBytesPerItem
) {
  if (
    !Number.isSafeInteger(largestPublishedItems) ||
    largestPublishedItems <= 0 ||
    !Number.isFinite(observedBytesPerItem) ||
    observedBytesPerItem < 0
  )
    throw new Error("No reliable historical capacity estimate")
  const bytes =
    64 * MiB +
    3 *
      largestPublishedItems *
      Math.max(baselineBytesPerItem, Math.ceil(observedBytesPerItem))
  if (!Number.isSafeInteger(bytes))
    throw new Error("Historical capacity estimate exceeds safe bounds")
  return bytes
}
export function historyOptions(
  limitText?: string,
  freeText?: string,
  followLatest = false
) {
  if (limitText !== undefined && !/^[1-5]$/.test(limitText))
    throw new Error("History limit must be 1–5")
  if (freeText !== undefined && !/^\d+$/.test(freeText))
    throw new Error("History minimum free GiB must be an integer")
  const limit = Number(limitText ?? "1"),
    minFreeGiB = Number(freeText ?? "3")
  if (!Number.isSafeInteger(minFreeGiB) || minFreeGiB < 3 || minFreeGiB > 1024)
    throw new Error("History minimum free GiB must be 3–1024")
  return {
    limit,
    minFreeBytes: minFreeGiB * GiB,
    ...(followLatest ? { followLatest: true } : {}),
  }
}

export async function publishedHistory(conn: PoolConnection, product: Product) {
  const [rows] = await conn.execute<RowDataPacket[]>(
    "SELECT b.version,p.run_id FROM game_build_releases p JOIN game_builds b ON b.id=p.build_id AND b.product=p.product JOIN sync_runs r ON r.id=p.run_id AND r.product=p.product AND r.locale=p.locale AND r.build_id=p.build_id WHERE p.product=? AND p.locale=? AND r.status='ready'",
    [product, DEFAULT_LOCALE]
  )
  return new Map(rows.map((row) => [String(row.version), Number(row.run_id)]))
}

export async function historyAttempts(conn: PoolConnection, product: Product) {
  const [rows] = await conn.execute<RowDataPacket[]>(
    "SELECT b.version,r.id,r.status,r.error,TIMESTAMPDIFF(SECOND,COALESCE(r.finished_at,r.started_at),NOW()) AS ageSeconds FROM game_builds b JOIN sync_runs r ON r.build_id=b.id AND r.product=b.product AND r.locale=? WHERE b.product=? ORDER BY r.id",
    [DEFAULT_LOCALE, product]
  )
  return new Map(
    rows.map((row) => {
      const status = String(row.status),
        error = String(row.error ?? ""),
        delay =
          status === "failed"
            ? /429|timeout|ETIMEDOUT|ECONNRESET/i.test(error)
              ? Math.max(
                  900,
                  Number(/retry after (\d+) seconds/.exec(error)?.[1] ?? 0)
                )
              : 3600
            : 0
      return [
        String(row.version),
        {
          runId: Number(row.id),
          status,
          error,
          retryInSeconds: Math.max(
            0,
            delay - Math.max(0, Number(row.ageSeconds))
          ),
        },
      ]
    })
  )
}

async function recordFailure(
  conn: PoolConnection,
  product: Product,
  version: string,
  error: unknown,
  priorId?: number
) {
  // Ingest already persists its own failed runs. A sidecar failure on a ready
  // private candidate gets a separate failed attempt, leaving the ready data
  // available for resume and any active/default run untouched.
  const attempts = await historyAttempts(conn, product)
  const attempt = attempts.get(version)
  if (!attempt || (attempt.status === "failed" && attempt.runId !== priorId))
    return
  await conn.execute(
    "INSERT INTO sync_runs(product,locale,build_id,status,finished_at,error) SELECT product,?,id,'failed',NOW(),? FROM game_builds WHERE product=? AND version=? AND NOT EXISTS (SELECT 1 FROM game_build_releases p WHERE p.product=game_builds.product AND p.locale=? AND p.build_id=game_builds.id)",
    [DEFAULT_LOCALE, message(error), product, version, DEFAULT_LOCALE]
  )
}

class CapacityPause extends Error {}
export async function historyCapacity(conn: PoolConnection) {
  const url = new URL(process.env.DATABASE_URL ?? "")
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    throw new Error("History capacity requires a local MySQL data directory")
  const [dirs] = await conn.query<RowDataPacket[]>(
    "SELECT @@datadir AS datadir"
  )
  const directory = dirs[0]?.datadir
  if (typeof directory !== "string" || !directory)
    throw new Error("MySQL data directory unavailable")
  let disk
  try {
    disk = await statfs(directory, { bigint: true })
  } catch {
    throw new Error("Cannot measure free space on MySQL data volume")
  }
  const available = Number(disk.bavail * disk.bsize)
  await conn.query("SET SESSION information_schema_stats_expiry=0")
  const [rows] = await conn.query<RowDataPacket[]>(
    "SELECT COALESCE(SUM(DATA_LENGTH),0) AS dataBytes,COALESCE(SUM(INDEX_LENGTH),0) AS indexBytes FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND ENGINE='InnoDB'"
  )
  const dataBytes = Number(rows[0]?.dataBytes),
    indexBytes = Number(rows[0]?.indexBytes)
  if (
    ![available, dataBytes, indexBytes].every(
      (n) => Number.isSafeInteger(n) && n >= 0
    )
  )
    throw new Error("Cannot determine history database capacity")
  const [builds] = await conn.query<RowDataPacket[]>(
    "SELECT COALESCE(MAX(r.matched_rows),0) AS largestPublishedItems FROM game_build_releases p JOIN sync_runs r ON r.id=p.run_id AND r.build_id=p.build_id AND r.product=p.product AND r.locale=p.locale WHERE p.product=? AND p.locale=? AND r.status='ready'",
    ["wowf", DEFAULT_LOCALE]
  )
  const largestPublishedItems = Number(builds[0]?.largestPublishedItems)
  if (
    !Number.isSafeInteger(largestPublishedItems) ||
    largestPublishedItems <= 0
  )
    throw new Error("No published Forever snapshot for capacity estimate")
  return { available, dataBytes, indexBytes, largestPublishedItems }
}

export async function historyImport(
  conn: PoolConnection,
  product: Product,
  version: string | undefined,
  options: ReturnType<typeof historyOptions>,
  deps: {
    list: (product: Product) => ReturnType<typeof listBuilds>
    latest?: typeof latest
    source: (table: Table, build: string) => AsyncIterable<Uint8Array>
    capacity: typeof historyCapacity
    report: (result: unknown) => void
  } = {
    list: listBuilds,
    source: streamDownload,
    capacity: historyCapacity,
    report: (result: unknown) => console.log(JSON.stringify(result)),
  }
) {
  if (options.followLatest && version !== undefined)
    throw new Error("Follow latest requires automatic history import")
  let versions: Awaited<ReturnType<typeof listBuilds>>
  let latestVersion: string | undefined
  try {
    versions = await deps.list(product)
    if (options.followLatest) {
      latestVersion = await (deps.latest ?? latest)(product, versions)
      if (!versions.some((row) => row.version === latestVersion))
        throw new Error("Latest build is not in product catalog")
    }
  } catch (error) {
    if (error instanceof WagoRateLimit) {
      deps.report({
        product,
        status: "rate-limited",
        retryAfterSeconds: error.retryAfterSeconds,
      })
      return 5
    }
    deps.report({ product, status: "retry", error: message(error) })
    return 3
  }
  if (version !== undefined && !versions.some((row) => row.version === version))
    throw new Error("Build does not belong to the requested product")
  const published = await publishedHistory(conn, product)
  const attempts = await historyAttempts(conn, product)
  const pending = versions.filter((row) => !published.has(row.version))
  const eligible = pending
    .filter((row) => (attempts.get(row.version)?.retryInSeconds ?? 0) === 0)
    .sort(
      (a, b) =>
        Number(attempts.has(a.version)) - Number(attempts.has(b.version))
    )
  const queued = eligible.map((row) => row.version)
  if (latestVersion) {
    const active = await candidateRun(
      conn,
      product,
      await current(conn, product)
    )
    if (!active)
      throw new Error("No verified current release for latest promotion")
    if (
      compareBuilds(latestVersion, active.version) > 0 &&
      (published.has(latestVersion) || queued.includes(latestVersion))
    ) {
      const i = queued.indexOf(latestVersion)
      if (i !== -1) queued.splice(i, 1)
      queued.unshift(latestVersion)
    }
  }
  const candidates =
    version !== undefined ? [version] : queued.slice(0, options.limit)
  if (!candidates.length) {
    deps.report({
      product,
      status: pending.length ? "waiting-retry" : "complete",
      published: published.size,
      pending: pending.length,
    })
    return pending.length ? 4 : 0
  }
  let failed = false
  let observedBytesPerItem = baselineBytesPerItem
  for (const candidate of candidates) {
    const started = performance.now()
    let before: Awaited<ReturnType<typeof historyCapacity>>
    let reserveBytes: number | undefined
    try {
      before = await deps.capacity(conn)
      reserveBytes = historyReserveBytes(
        before.largestPublishedItems,
        observedBytesPerItem
      )
      if (before.available < options.minFreeBytes + reserveBytes)
        throw new CapacityPause(
          "History paused: insufficient free space on MySQL data volume"
        )
    } catch (error) {
      deps.report({
        product,
        version: candidate,
        status: "capacity-paused",
        error: message(error),
        reserveBytes,
        minFreeBytes: options.minFreeBytes,
      })
      return 2
    }
    let bytes = 0,
      nextCheck = 0
    async function guard() {
      try {
        const cap = await deps.capacity(conn)
        if (cap.available < options.minFreeBytes)
          throw new CapacityPause("History paused: free space reserve reached")
      } catch (error) {
        if (error instanceof CapacityPause) throw error
        throw new CapacityPause("History paused: unable to measure data volume")
      }
    }
    async function* source(table: Table, build: string) {
      await guard()
      for await (const chunk of deps.source(table, build)) {
        bytes += chunk.byteLength
        if (bytes > nextCheck) {
          await guard()
          nextCheck += 16 * 1024 ** 2
        }
        yield chunk
      }
    }
    try {
      const result = await locked(
        conn,
        async () => {
          const indexed = (await publishedHistory(conn, product)).get(candidate)
          if (indexed !== undefined) {
            const ready = await candidateRun(conn, product, indexed)
            if (!ready || ready.version !== candidate)
              throw new Error("Historical pointer inconsistent")
            const status = await completeness(conn, indexed, ready.matchedRows)
            if (!status.base || !status.details || !status.labels)
              throw new Error("Published historical snapshot incomplete")
            if (latestVersion === candidate)
              return {
                ...(await publishHistorical(
                  conn,
                  indexed,
                  product,
                  guard,
                  latestVersion
                )),
                skipped: true,
              }
            return { ...ready, skipped: true }
          }
          const priorId = (await historyAttempts(conn, product)).get(
            candidate
          )?.runId
          try {
            const run = await ingest(
              conn,
              candidate,
              (table) => source(table, candidate),
              1,
              product,
              true,
              guard
            )
            const ready = await candidateRun(conn, product, run.runId)
            if (!ready || ready.version !== candidate)
              throw new Error("Historical candidate missing")
            const complete = await completeness(
              conn,
              run.runId,
              ready.matchedRows
            )
            if (!complete.base)
              throw new Error("Historical candidate base count mismatch")
            if (!complete.details)
              await syncDetails(
                conn,
                (v) => source("ItemSparse", v),
                product,
                run.runId,
                guard
              )
            if (!complete.labels)
              await syncLabels(conn, source, product, run.runId, guard)
            return {
              ...(await publishHistorical(
                conn,
                run.runId,
                product,
                guard,
                latestVersion === candidate ? latestVersion : undefined
              )),
              skipped: false,
            }
          } catch (error) {
            await recordFailure(conn, product, candidate, error, priorId)
            throw error
          }
        },
        product
      )
      const after = await deps.capacity(conn)
      if (!result.skipped && result.matchedRows > 0) {
        const growth = Math.max(
          0,
          after.dataBytes +
            after.indexBytes -
            before.dataBytes -
            before.indexBytes
        )
        observedBytesPerItem = Math.max(
          observedBytesPerItem,
          Math.ceil(growth / result.matchedRows)
        )
      }
      deps.report({
        product,
        status: result.skipped ? "skipped" : "published",
        ...result,
        bytes,
        elapsedMs: Math.round(performance.now() - started),
        before,
        after,
        reserveBytes,
        minFreeBytes: options.minFreeBytes,
        observedBytesPerItem,
        deltaDataBytes: after.dataBytes - before.dataBytes,
        deltaIndexBytes: after.indexBytes - before.indexBytes,
      })
      if (after.available < options.minFreeBytes) return 2
    } catch (error) {
      failed = true
      let after
      try {
        after = await deps.capacity(conn)
      } catch {}
      deps.report({
        product,
        version: candidate,
        status:
          error instanceof CapacityPause
            ? "capacity-paused"
            : error instanceof WagoRateLimit
              ? "rate-limited"
              : "failed",
        retryAfterSeconds:
          error instanceof WagoRateLimit ? error.retryAfterSeconds : undefined,
        error: message(error),
        bytes,
        elapsedMs: Math.round(performance.now() - started),
        before,
        after,
      })
      if (error instanceof WagoRateLimit) return 5
      if (
        error instanceof CapacityPause ||
        !after ||
        after.available < options.minFreeBytes
      )
        return 2
    }
  }
  const final = await publishedHistory(conn, product)
  const remaining = versions.filter((row) => !final.has(row.version)).length
  deps.report({
    product,
    status:
      remaining === 0
        ? "complete"
        : failed
          ? "batch-failed"
          : "batch-completed",
    published: versions.length - remaining,
    remaining,
    attempted: candidates.length,
  })
  return failed ? 3 : 0
}
