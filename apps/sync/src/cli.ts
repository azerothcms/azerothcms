import "@workspace/database/env"
import { parseArgs } from "node:util"
import {
  DEFAULT_LOCALE,
  DEFAULT_PRODUCT,
  isProduct,
  type Product,
} from "@workspace/database/products"
import {
  openDatabase,
  findPublishedItem,
  type RowDataPacket,
} from "@workspace/database"
import { locked, current, ingest, publish, message } from "./store.ts"
import { latest, validateBuild, download } from "./wago.ts"

// Conservative first-import floors per catalog; later builds also use the
// same-product published baseline to detect unexpectedly truncated imports.
const minimumRows: Record<Product, number> = {
  wow: 100_000,
  wow_classic: 20_000,
  wow_classic_era: 5_000,
  wowf: 5_000,
}

async function main() {
  const { values, positionals } = parseArgs({
    options: { product: { type: "string", default: DEFAULT_PRODUCT } },
    allowPositionals: true,
  })
  const product = values.product
  if (!isProduct(product)) throw new Error("Unknown product")
  const [command, value, expected, ...extra] = positionals
  if (command === "latest" && !value) return console.log(await latest(product))
  const importing = command === "import" && !expected
  const switching =
    command === "publish" &&
    /^\d+$/.test(value ?? "") &&
    /^\d+$/.test(expected ?? "") &&
    !extra.length
  if (!importing && !switching && !(command === "status" && !value))
    throw new Error(
      "Usage: latest | import [version] | status | publish <readyId> <expectedCurrentId> [--product <product>]"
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
              minimumRows[product],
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
