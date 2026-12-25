import "@workspace/database/env"
import {
  openDatabase,
  findPublishedItem,
  type RowDataPacket,
} from "@workspace/database"
import { locked, current, ingest, publish, message } from "./store.ts"
import { latest, versionOf, download } from "./wago.ts"

async function main() {
  const [command, value, expected, ...extra] = process.argv.slice(2)
  if (command === "latest" && !value) return console.log(await latest())
  const importing = command === "import" && !expected
  const switching =
    command === "publish" &&
    /^\d+$/.test(value ?? "") &&
    /^\d+$/.test(expected ?? "") &&
    !extra.length
  if (!importing && !switching && !(command === "status" && !value))
    throw new Error(
      "Usage: latest | import [version] | status | publish <readyId> <expectedCurrentId>"
    )
  const { db, pool } = openDatabase()
  try {
    const conn = await pool.getConnection()
    try {
      if (command === "status") {
        const [rows] = await conn.query<RowDataPacket[]>(
          "SELECT r.id,b.version,r.status,r.item_rows,r.sparse_rows,r.matched_rows,r.error FROM sync_runs r JOIN game_builds b ON r.build_id=b.id WHERE r.product='wow' AND r.locale='zhCN' ORDER BY r.id DESC LIMIT 10"
        )
        console.table(rows)
        console.log({
          active: await current(conn),
          sample: await findPublishedItem(db, "wow", "zhCN", 25),
        })
        return
      }
      await locked(conn, async () => {
        if (switching) {
          console.log(await publish(conn, Number(value), Number(expected)))
          return
        }
        const version = value ? versionOf(value) : await latest()
        console.log(
          await ingest(
            conn,
            version,
            (table) => download(table, version),
            100_000
          )
        )
      })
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
