import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { openDatabase } from "../../packages/database/src/index.ts"

const pins = [
  [
    "0000_game_data",
    1798181831105,
    "99ae55f8a19d78004a49b8fed3afef1bd0b8243d44835429302540fe9df9f5e6",
  ],
  [
    "0001_item_labels",
    1798190430586,
    "3582034148a98c59e383ddad000ced798d194380cd9ba267b0149fa25901be82",
  ],
  [
    "0002_item_details",
    1798191455216,
    "1b23236c069772b5d8924901e16a20399f12db49c01ab35e26b057ad7bfb9f92",
  ],
  [
    "0003_item_combat_details",
    1798194472107,
    "0a3c4b2749765ed35ed787536b6248656e9419f661bff6318c73509b41e46aaf",
  ],
]

export function reviewed() {
  return pins.map(([name, when, hash]) => {
    const sql = readFileSync(
      new URL(
        "../../packages/database/migrations/" + name + ".sql",
        import.meta.url
      ),
      "utf8"
    )
    if (createHash("sha256").update(sql).digest("hex") !== hash)
      throw Error("Unapproved SQL")
    return {
      hash,
      when,
      statements: sql
        .split("--> statement-breakpoint")
        .map((s) => s.trim())
        .filter(Boolean),
    }
  })
}

export async function upgrade(conn) {
  const steps = reviewed()
  const [[lock]] = await conn.query(
    "SELECT GET_LOCK(CONCAT(DATABASE(),':approved-migration'),0) AS ok"
  )
  if (lock.ok !== 1) throw Error("Migration locked")
  try {
    const [rows] = await conn.query(
      "SELECT hash,created_at FROM __drizzle_migrations ORDER BY created_at"
    )
    if (
      ![3, 4].includes(rows.length) ||
      rows.some(
        (r, i) =>
          r.hash !== steps[i].hash || Number(r.created_at) !== steps[i].when
      )
    )
      throw Error("Unexpected migration history")
    if (rows.length === 3) {
      const [[partial]] = await conn.query(
        "SELECT COUNT(*) n FROM information_schema.columns WHERE table_schema=DATABASE() AND (table_name IN ('game_item_bind_types','game_item_inventory_types') OR (table_name='game_item_details' AND column_name IN ('bonding','damage_type')))"
      )
      if (partial.n) throw Error("Partial migration")
      const step = steps[3]
      for (const sql of step.statements) await conn.query(sql)
      await conn.execute(
        "INSERT INTO __drizzle_migrations(hash,created_at) VALUES (?,?)",
        [step.hash, step.when]
      )
    }
    await conn.query(
      "SELECT d.bonding,d.damage_type,d.min_damage_4,d.max_damage_4,b.bonding,i.inventory_type FROM game_item_details d,game_item_bind_types b,game_item_inventory_types i LIMIT 0"
    )
  } finally {
    await conn.query(
      "SELECT RELEASE_LOCK(CONCAT(DATABASE(),':approved-migration'))"
    )
  }
}
if (import.meta.main) {
  const { pool } = openDatabase()
  try {
    const conn = await pool.getConnection()
    try {
      await upgrade(conn)
    } finally {
      conn.destroy()
    }
  } catch (error) {
    console.error("Migration stopped", error.code ?? error.message)
    process.exitCode = 1
  } finally {
    await pool.end()
  }
}
