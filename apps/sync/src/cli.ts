import "@workspace/database/env"
import { parseArgs } from "node:util"
import {
  DEFAULT_LOCALE,
  DEFAULT_PRODUCT,
  isProduct,
} from "@workspace/database/products"
import {
  openDatabase,
  findPublishedItem,
  type RowDataPacket,
} from "@workspace/database"
import {
  locked,
  current,
  ingest,
  publish,
  message,
  syncLabels,
  syncDetails,
} from "./store.ts"
import {
  historyAttempts,
  historyImport,
  historyOptions,
  publishedHistory,
} from "./history.ts"
import {
  latest,
  validateBuild,
  download,
  streamDownload,
  listBuilds,
} from "./wago.ts"

// Conservative first-import floors per catalog; later builds also use the
// same-product published baseline to detect unexpectedly truncated imports.
const minimumRows = 5_000

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      product: { type: "string", default: DEFAULT_PRODUCT },
      limit: { type: "string" },
      "follow-latest": { type: "boolean" },
      "min-free-gib": { type: "string" },
    },
    allowPositionals: true,
  })
  const product = values.product
  if (!isProduct(product)) throw new Error("Unknown product")
  const [command, value, expected, ...extra] = positionals
  if (command === "history") {
    if (
      (value !== "list" && value !== "import") ||
      extra.length ||
      (value === "list" &&
        (expected ||
          values.limit ||
          values["min-free-gib"] ||
          values["follow-latest"]))
    )
      throw new Error(
        "Usage: history list | history import [version] [--limit 1-5] [--min-free-gib 3+] [--follow-latest] --product <code>"
      )
    const { pool } = openDatabase()
    try {
      const conn = await pool.getConnection()
      try {
        if (value === "list") {
          const builds = await listBuilds(product),
            published = await publishedHistory(conn, product),
            attempts = await historyAttempts(conn, product)
          console.log(
            JSON.stringify({
              product,
              count: builds.length,
              published: published.size,
              builds: builds.map((row) => ({
                ...row,
                runId: published.get(row.version) ?? null,
                attempt: attempts.get(row.version) ?? null,
                status: published.has(row.version)
                  ? "published"
                  : attempts.has(row.version)
                    ? attempts.get(row.version)?.status === "failed"
                      ? "retry"
                      : "candidate"
                    : "pending",
              })),
            })
          )
        } else {
          if (expected && (values.limit || values["follow-latest"]))
            throw new Error(
              "Explicit history version cannot be combined with --limit or --follow-latest"
            )
          process.exitCode = await historyImport(
            conn,
            product,
            expected,
            historyOptions(
              values.limit,
              values["min-free-gib"],
              values["follow-latest"]
            )
          )
        }
      } finally {
        conn.release()
      }
    } finally {
      await pool.end()
    }
    return
  }
  if (values.limit || values["min-free-gib"] || values["follow-latest"])
    throw new Error("History options require history import")
  if (command === "latest" && !value) return console.log(await latest(product))
  const importing = command === "import" && !expected
  const labeling = command === "labels" && !value
  const detailing = command === "details" && !value
  const switching =
    command === "publish" &&
    /^\d+$/.test(value ?? "") &&
    /^\d+$/.test(expected ?? "") &&
    !extra.length
  if (
    !importing &&
    !switching &&
    !labeling &&
    !detailing &&
    !(command === "status" && !value)
  )
    throw new Error(
      "Usage: latest | import [version] | status | publish <readyId> <expectedCurrentId> | labels | details [--product <product>]"
    )
  const { db, pool } = openDatabase()
  try {
    const conn = await pool.getConnection()
    try {
      if (command === "status") {
        const [rows] = await conn.query<RowDataPacket[]>(
          "SELECT r.id,b.version,r.status,r.item_rows,r.sparse_rows,r.matched_rows,r.error FROM sync_runs r JOIN game_builds b ON r.build_id=b.id WHERE r.product=? AND r.locale=? ORDER BY r.id DESC LIMIT 10",
          [product, DEFAULT_LOCALE]
        )
        console.table(rows)
        console.log({
          active: await current(conn, product),
          sample: await findPublishedItem(db, product, DEFAULT_LOCALE, 25),
        })
        return
      }
      if (labeling) {
        console.log(await syncLabels(conn, download, product))
        return
      }
      if (detailing) {
        console.log(
          await syncDetails(
            conn,
            (version) => streamDownload("ItemSparse", version),
            product
          )
        )
        return
      }
      await locked(
        conn,
        async () => {
          if (switching) {
            console.log(
              await publish(conn, Number(value), Number(expected), product)
            )
            return
          }
          const version = value
            ? await validateBuild(value, product)
            : await latest(product)
          console.log(
            await ingest(
              conn,
              version,
              (table) => download(table, version),
              minimumRows,
              product
            )
          )
        },
        product
      )
    } finally {
      conn.release()
    }
  } finally {
    await pool.end()
  }
}
main().catch((error) => {
  console.error(message(error))
  process.exitCode = 1
})
