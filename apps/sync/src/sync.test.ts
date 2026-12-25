import "@workspace/database/env"
import { openDatabase, type RowDataPacket } from "@workspace/database"
import { test } from "node:test"
import assert from "node:assert/strict"
import { collect, type Source, type Item } from "./parse.ts"
import { current, ingest, publish, locked } from "./store.ts"
import { versionOf } from "./wago.ts"

const item =
  "\ufeffID,ClassID,SubclassID,IconFileDataID\n25,2,7,135274\n35,2,8,0\n36,2,7,\n"
const header = "Display_lang,ID,OverallQualityID,ItemLevel,InventoryType\n"
const sparse =
  header + '孤立,37,0,2,1\n,35,0,2,1\n"破损,的""短剑""\n中文",25,0,1,21\n'
const source = (a = item, b = sparse): Source =>
  async function* (table) {
    const data = Buffer.from(table === "Item" ? a : b)
    for (let i = 0; i < data.length; i += 13) yield data.subarray(i, i + 13)
  }

test("join by ID, preserve zero, parse BOM, quotes and multiline UTF-8", async () => {
  const rows: Item[] = []
  const counts = await collect(source(), async (batch) => {
    rows.push(...batch)
  })
  assert.deepEqual(counts, {
    itemRows: 3,
    sparseRows: 3,
    matched: 1,
    itemOnly: 1,
    sparseOnly: 1,
    missingName: 1,
  })
  assert.equal(rows[0]?.name, '破损,的"短剑"\n中文')
  assert.equal(rows[0]?.quality, 0)
  assert.equal(rows[0]?.icon, 135274)
})
test("reject malformed input", async () => {
  assert.throws(() => versionOf("../bad"))
  for (const bad of [
    source("bad\n"),
    source(item + "25,2,7,3\n"),
    source(item, sparse + "x,25,1,1,1\n"),
    source(item, header + '"broken'),
    source(item, header + "x,0,1,2,3\n"),
    source(item, header + "x,99,0,1,1\n"),
  ]) {
    await assert.rejects(collect(bad, async () => {}))
  }
})

test("isolated import, retry, publication, stale updates and rollback", async () => {
  const { pool } = openDatabase()
  try {
    const conn = await pool.getConnection()
    const other = await pool.getConnection()
    try {
      // MySQL temporary tables are connection-local and disappear on disconnect.
      for (const table of [
        "game_builds",
        "sync_runs",
        "game_items",
        "game_item_locales",
        "game_releases",
      ]) {
        await conn.query(`CREATE TEMPORARY TABLE tmp_${table} LIKE ${table}`)
        await conn.query(`ALTER TABLE tmp_${table} RENAME TO ${table}`)
      }
      await locked(conn, async () => {
        await assert.rejects(
          locked(other, async () => {}),
          /Another sync/
        )
        await conn.query(
          "INSERT INTO sync_runs (product, locale, build_id) VALUES ('wow', 'zhCN', 99)"
        )
        const first = await ingest(conn, "1.0.0.1", source(), 1)
        const [interrupted] = await conn.query<RowDataPacket[]>(
          "SELECT status FROM sync_runs WHERE build_id=99"
        )
        assert.equal(interrupted[0]?.status, "failed")
        assert.equal(await current(conn), 0)
        await publish(conn, first.runId, 0)
        assert.equal(
          (await ingest(conn, "1.0.0.1", source("bad"), 1)).runId,
          first.runId
        )
        await assert.rejects(
          ingest(conn, "1.0.0.2", source(), 2),
          /Only 1 matches/
        )
        const [failed] = await conn.query<RowDataPacket[]>(
          "SELECT id,status FROM sync_runs ORDER BY id DESC LIMIT 1"
        )
        assert.equal(failed[0]?.status, "failed")
        await assert.rejects(
          publish(conn, failed[0]!.id, first.runId),
          /not ready/
        )
        assert.equal(await current(conn), first.runId)
        const second = await ingest(conn, "1.0.0.2", source(), 1)
        await assert.rejects(publish(conn, second.runId, 0), /changed/)
        await publish(conn, second.runId, first.runId)
        await publish(conn, first.runId, second.runId)
        assert.equal(await current(conn), first.runId)
        const [rows] = await conn.query<RowDataPacket[]>(
          "SELECT COUNT(*) AS n FROM game_items"
        )
        assert.equal(rows[0]?.n, 2)
      })
    } finally {
      conn.destroy()
      other.release()
    }
  } finally {
    await pool.end()
  }
})
