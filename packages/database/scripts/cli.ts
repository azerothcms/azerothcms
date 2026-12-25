import "./env.ts"
import { fileURLToPath } from "node:url"
import { migrate } from "drizzle-orm/mysql2/migrator"
import { getTableName } from "drizzle-orm"
import type { RowDataPacket } from "mysql2"
import { openDatabase } from "../src/index.ts"
import * as schema from "../src/schema.ts"

async function run() {
  const command = process.argv[2]
  if (command !== "migrate" && command !== "check")
    throw new Error("Expected migrate or check")
  const { pool, db } = openDatabase()
  try {
    if (command === "migrate") {
      await migrate(db, {
        migrationsFolder: fileURLToPath(
          new URL("../migrations/", import.meta.url)
        ),
      })
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND ENGINE='InnoDB' AND TABLE_COLLATION LIKE 'utf8mb4%'"
    )
    const names = new Set(rows.map((row) => row.TABLE_NAME))
    const tables = Object.values(schema).map((t) => getTableName(t))
    const missing = tables.filter((t) => !names.has(t))
    if (missing.length)
      throw new Error("Missing or incompatible tables: " + missing.join(", "))
    console.log("MySQL OK: " + tables.length + " InnoDB/utf8mb4 tables")
  } finally {
    await pool.end()
  }
}
run().catch((error) => {
  const cause = error.cause ?? error
  console.error(
    "Database command failed:",
    cause.code ??
      (error instanceof TypeError ? "Invalid configuration" : error.message)
  )
  process.exitCode = 1
})
