import "./env.ts"
import { openDatabase } from "../src/index.ts"
import { cleanupNonWowf } from "./cleanup.ts"
const args = process.argv.slice(2)
const apply =
  args.length === 2 &&
  args[0] === "--apply" &&
  args[1] === "--confirm=DELETE-NON-WOWF"
if (args.length && !apply)
  throw new Error(
    "Dry-run: no arguments. Apply requires --apply --confirm=DELETE-NON-WOWF."
  )
const url = new URL(process.env.DATABASE_URL ?? "")
if (url.pathname !== "/azerothcms")
  throw new Error("Cleanup is restricted to the azerothcms database.")
const { pool } = openDatabase(url.toString())
try {
  const conn = await pool.getConnection()
  try {
    console.log(
      JSON.stringify(await cleanupNonWowf(conn, "azerothcms", apply), null, 2)
    )
  } finally {
    conn.release()
  }
} finally {
  await pool.end()
}
