import { spawnSync } from "node:child_process"
import { readFileSync, writeFileSync, renameSync, statfsSync } from "node:fs"
import { fileURLToPath } from "node:url"

const state = "/var/lib/azerothcms-history"
const cli = fileURLToPath(
  new URL("../../apps/sync/src/cli.ts", import.meta.url)
)
const reserve = 12 * 1024 ** 3
const allowed = new Set([
  "published",
  "skipped",
  "failed",
  "batch-completed",
  "batch-failed",
  "retry",
  "complete",
  "waiting-retry",
  "capacity-paused",
  "rate-limited",
])

function numbers(obj, keys) {
  return Object.fromEntries(
    keys.filter((k) => Number.isSafeInteger(obj?.[k])).map((k) => [k, obj[k]])
  )
}
export function summarize(stdout) {
  const records = []
  for (const line of stdout.split("\n")) {
    let row
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    if (row?.product !== "wowf" || !allowed.has(row.status)) continue
    const record = {
      status: row.status,
      ...numbers(row, [
        "runId",
        "previousRunId",
        "activeRunId",
        "buildId",
        "matchedRows",
        "sparseRows",
        "itemRows",
        "elapsedMs",
        "bytes",
        "deltaDataBytes",
        "deltaIndexBytes",
        "published",
        "pending",
        "remaining",
        "attempted",
        "retryAfterSeconds",
      ]),
    }
    for (const key of ["version", "previousVersion", "activeVersion"]) {
      if (
        typeof row[key] === "string" &&
        row[key].length <= 64 &&
        /^\d+\.\d+\.\d+\.\d+$/.test(row[key])
      )
        record[key] = row[key]
    }
    if (typeof row.defaultAdvanced === "boolean")
      record.defaultAdvanced = row.defaultAdvanced
    for (const key of ["before", "after"])
      if (row[key])
        record[key] = numbers(row[key], [
          "available",
          "dataBytes",
          "indexBytes",
        ])
    records.push(record)
  }
  return records
}

export function outcome(exit, records) {
  if (exit === 2) return { delay: 3600, status: "capacity-paused" }
  if (exit === 5 || records.some((r) => r.status === "rate-limited"))
    return {
      delay: Math.max(900, ...records.map((r) => r.retryAfterSeconds ?? 0)),
      status: "rate-limited",
    }
  if (exit === 3 || exit === 4) return { delay: 0, status: "retry" }
  if (exit === 0 && records.length)
    return {
      delay: records.at(-1).status === "complete" ? 21600 : 0,
      status: records.at(-1).status,
    }
  return { delay: 1800, status: "error" }
}

async function capacity() {
  const { openDatabase } = await import("../../packages/database/src/index.ts")
  const { historyCapacity } = await import("../../apps/sync/src/history.ts")
  const { pool } = openDatabase()
  try {
    const conn = await pool.getConnection()
    try {
      return await historyCapacity(conn)
    } finally {
      conn.destroy()
    }
  } finally {
    await pool.end()
  }
}

export async function tick(previous, now, probe, execute) {
  if (previous?.until > now) return null
  let cap
  try {
    cap = await probe()
  } catch {}
  const enough =
    cap && Number.isSafeInteger(cap.available) && cap.available >= reserve
  const { status, stdout } = enough ? execute() : { status: 2, stdout: "" }
  const records = summarize(stdout ?? "")
  const result = outcome(status, records)
  const finished = Math.floor(Date.now() / 1000)
  return {
    product: "wowf",
    at: finished,
    until: finished + result.delay,
    status: result.status,
    capacity: numbers(cap, ["available", "dataBytes", "indexBytes"]),
    records,
  }
}

function save(file, record) {
  const name = state + "/" + file
  writeFileSync(name + ".part", JSON.stringify(record) + "\n", { mode: 0o600 })
  renameSync(name + ".part", name)
}
async function main() {
  let previous
  try {
    previous = JSON.parse(readFileSync(state + "/latest.json", "utf8"))
  } catch (e) {
    if (e.code !== "ENOENT") throw e
  }
  const result = await tick(
    previous,
    Math.floor(Date.now() / 1000),
    async () => {
      const disk = statfsSync("/tmp")
      if (disk.bavail * disk.bsize < reserve) return null
      return capacity()
    },
    () =>
      spawnSync(
        process.execPath,
        [
          cli,
          "history",
          "import",
          "--follow-latest",
          "--product",
          "wowf",
          "--limit",
          "1",
          "--min-free-gib",
          "10",
        ],
        { encoding: "utf8", timeout: 3000000, maxBuffer: 1024 * 1024 }
      )
  )
  if (!result) return
  save("latest.json", result)
  for (const record of result.records)
    if (record.status === "published" && record.version)
      save(record.version + ".json", result)
  if (result.records.some((r) => r.defaultAdvanced))
    save("last-advance.json", result)
  console.log(JSON.stringify(result))
  if (result.status === "error") process.exitCode = 1
}
if (import.meta.main)
  main().catch(() => {
    console.error("History worker failed")
    process.exitCode = 1
  })
