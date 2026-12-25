import "@workspace/database/env"
import { openDatabase, type RowDataPacket } from "@workspace/database"
import { test } from "node:test"
import assert from "node:assert/strict"
import { collect, type Source, type Item } from "./parse.ts"
import { current, ingest, publish, locked } from "./store.ts"
import { latest, validateBuild, versionOf } from "./wago.ts"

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

test("optional item fields can be absent, but required fields and supplied values stay strict", async () => {
  const fixture = source("ID\n25\n", "ID,Display_lang\n25,Classic item\n")
  const rows: Item[] = []
  const stats = await collect(fixture, async (batch) => {
    rows.push(...batch)
  })
  assert.equal(stats.matched, 1)
  assert.deepEqual(rows, [
    {
      id: 25,
      name: "Classic item",
      classId: null,
      subclassId: null,
      icon: null,
      quality: null,
      level: null,
      slot: null,
    },
  ])
  for (const malformed of [
    source("ClassID\n2\n", "ID,Display_lang\n25,Name\n"),
    source("ID\n25\n", "ID\n25\n"),
    source("ID,ID\n25,25\n", "ID,Display_lang\n25,Name\n"),
    source("ID,ClassID,ClassID\n25,1,2\n", "ID,Display_lang\n25,Name\n"),
    source("ID,ClassID\n25,bad\n", "ID,Display_lang\n25,Name\n"),
    source("ID\n25\n", "ID,Display_lang,OverallQualityID\n25,Name,-1\n"),
    source("ID\n25\n", "ID,Display_lang,Display_lang\n25,Name,Name\n"),
  ]) {
    await assert.rejects(collect(malformed, async () => {}))
  }
})

test("Wago build discovery validates the requested product, including explicit historical builds", async (t) => {
  const catalogue = {
    wow: [{ product: "wow", version: "1.0.0.1" }],
    wowf: [{ product: "wowf", version: "1.0.0.2" }],
    wow_classic: [{ product: "wow", version: "1.0.0.1" }],
  }
  const responses: [string, unknown][] = [
    ["/api/builds/wow/latest", { product: "wow", version: "1.0.0.1" }],
    ["/api/builds/wowf/latest", { product: "wowf", version: "1.0.0.2" }],
    ["/api/builds/wowf/latest", { product: "wow", version: "1.0.0.1" }],
    ["/api/builds/wowf/latest", { product: "wowf", version: "bad" }],
    ["/api/builds", catalogue],
    ["/api/builds", catalogue],
    ["/api/builds", catalogue],
  ]
  t.mock.method(globalThis, "fetch", async (input: unknown) => {
    const next = responses.shift()
    assert.ok(next)
    assert.equal(String(input), "https://wago.tools" + next[0])
    return new Response(JSON.stringify(next[1]), { status: 200 })
  })
  assert.equal(await latest(), "1.0.0.1")
  assert.equal(await latest("wowf"), "1.0.0.2")
  await assert.rejects(latest("wowf"), /Unexpected Wago product/)
  await assert.rejects(latest("wowf"), /Invalid Wago build/)
  assert.equal(await validateBuild("1.0.0.2", "wowf"), "1.0.0.2")
  await assert.rejects(validateBuild("1.0.0.1", "wowf"), /does not belong/)
  await assert.rejects(
    validateBuild("1.0.0.1", "wow_classic"),
    /does not belong/
  )
  await assert.rejects(validateBuild("../bad", "wowf"), /Invalid Wago build/)
  assert.equal(responses.length, 0)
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
test("product scopes isolate locks, builds, item IDs, failures and publication", async () => {
  const { pool } = openDatabase()
  const fixture = (name: string, extra = false) =>
    source(
      extra ? "ID\n25\n26\n" : "ID\n25\n",
      "ID,Display_lang\n25," + name + "\n" + (extra ? "26,Second item\n" : "")
    )
  try {
    const conn = await pool.getConnection()
    const other = await pool.getConnection()
    try {
      // Both ingestion and publication use temporary tables. The second
      // connection only exercises session advisory locks; it never writes data.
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
          locked(other, async () => {}, "wow"),
          /Another sync/
        )
        assert.equal(
          await locked(other, async () => "allowed", "wowf"),
          "allowed"
        )
        await conn.query(
          "INSERT INTO sync_runs (product,locale,build_id) VALUES ('wow','zhCN',99),('wowf','zhCN',99)"
        )
        const retail = await ingest(
          conn,
          "1.0.0.1",
          fixture("Retail item", true),
          1
        )
        const [interrupted] = await conn.query<RowDataPacket[]>(
          "SELECT product,status FROM sync_runs WHERE build_id=99 ORDER BY product"
        )
        assert.deepEqual(
          interrupted.map((row) => [row.product, row.status]),
          [
            ["wow", "failed"],
            ["wowf", "loading"],
          ]
        )
        await publish(conn, retail.runId, 0)
        assert.equal(await current(conn, "wowf"), 0)
        await assert.rejects(
          publish(conn, retail.runId, 0, "wowf"),
          /not ready/
        )
        await locked(
          conn,
          async () => {
            await assert.rejects(
              locked(other, async () => {}, "wowf"),
              /Another sync/
            )
            const forever = await ingest(
              conn,
              "1.0.0.1",
              fixture("Forever item"),
              1,
              "wowf"
            )
            assert.notEqual(forever.runId, retail.runId)
            assert.equal(
              (await ingest(conn, "1.0.0.1", fixture("unused"), 1, "wowf"))
                .runId,
              forever.runId
            )
            await publish(conn, forever.runId, 0, "wowf")
            assert.equal(await current(conn, "wowf"), forever.runId)
            assert.equal(await current(conn), retail.runId)
            await assert.rejects(
              publish(conn, forever.runId, retail.runId),
              /not ready/
            )
            const [rows] = await conn.query<RowDataPacket[]>(
              "SELECT b.product,b.version,r.id,t.name,i.class_id FROM game_builds b JOIN sync_runs r ON r.build_id=b.id AND r.product=b.product JOIN game_items i ON i.run_id=r.id JOIN game_item_locales t ON t.run_id=r.id AND t.item_id=i.item_id WHERE b.version='1.0.0.1' AND i.item_id=25 ORDER BY b.product"
            )
            assert.deepEqual(
              rows.map((row) => [
                row.product,
                row.version,
                Number(row.id),
                row.name,
                row.class_id,
              ]),
              [
                ["wow", "1.0.0.1", retail.runId, "Retail item", null],
                ["wowf", "1.0.0.1", forever.runId, "Forever item", null],
              ]
            )
            const [resolved] = await conn.query<RowDataPacket[]>(
              "SELECT product,status FROM sync_runs WHERE build_id=99 ORDER BY product"
            )
            assert.deepEqual(
              resolved.map((row) => [row.product, row.status]),
              [
                ["wow", "failed"],
                ["wowf", "failed"],
              ]
            )
            await assert.rejects(
              ingest(conn, "1.0.0.2", fixture("Rejected item"), 2, "wowf"),
              /Only 1 matches/
            )
            assert.equal(await current(conn, "wowf"), forever.runId)
            assert.equal(await current(conn), retail.runId)
            const [failed] = await conn.query<RowDataPacket[]>(
              "SELECT r.id,r.status,i.item_id FROM sync_runs r JOIN game_builds b ON b.id=r.build_id LEFT JOIN game_items i ON i.run_id=r.id WHERE b.product='wowf' AND b.version='1.0.0.2'"
            )
            assert.equal(failed[0]?.status, "failed")
            assert.equal(failed[0]?.item_id, null)
            await assert.rejects(
              publish(conn, Number(failed[0]?.id), forever.runId, "wowf"),
              /not ready/
            )
            const replacement = await ingest(
              conn,
              "1.0.0.2",
              fixture("Updated item", true),
              1,
              "wowf"
            )
            await assert.rejects(
              publish(conn, replacement.runId, 0, "wowf"),
              /changed/
            )
            assert.equal(await current(conn, "wowf"), forever.runId)
            await publish(conn, replacement.runId, forever.runId, "wowf")
            // Historical builds are preserved as independent ready batches.
            const older = await ingest(
              conn,
              "1.0.0.0",
              fixture("Old item"),
              1,
              "wowf"
            )
            assert.notEqual(older.runId, replacement.runId)
            assert.equal(await current(conn, "wowf"), replacement.runId)
            assert.equal(await current(conn), retail.runId)
            await publish(conn, forever.runId, replacement.runId, "wowf")
            assert.equal(await current(conn, "wowf"), forever.runId)
            assert.equal(await current(conn), retail.runId)
          },
          "wowf"
        )
        // Releasing one product cannot unlock a still-held different product.
        assert.equal(
          await locked(other, async () => "allowed", "wowf"),
          "allowed"
        )
        await assert.rejects(
          locked(other, async () => {}, "wow"),
          /Another sync/
        )
      })
    } finally {
      conn.destroy()
      other.release()
    }
  } finally {
    await pool.end()
  }
})
