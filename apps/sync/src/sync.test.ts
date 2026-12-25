import "@workspace/database/env"
import { openDatabase, type RowDataPacket } from "@workspace/database"
import { test } from "node:test"
import assert from "node:assert/strict"
import { collect, type Source, type Item } from "./parse.ts"
import { current, ingest, publish, locked, syncLabels } from "./store.ts"
import { collectLabels, type LabelSource } from "./labels.ts"
import { latest, validateBuild, versionOf, type LabelTable } from "./wago.ts"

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

const classLabels =
  "ID,ClassName_lang,ClassID\n99,消耗品,0\n17,武器,2\n42,宝石,3\n"
const subclassLabels =
  "DisplayName_lang,VerboseName_lang,ID,ClassID,SubClassID\nNewItem,,1,0,-1\n其他,,2,0,0\n斧,单手斧,3,2,0\n斧,双手斧,4,2,1\n"
const qualityLabels =
  "ID,BaseTag,TagText_lang,Flags\n" +
  Array.from(
    { length: 9 },
    (_, i) => `${i + 1},ITEM_QUALITY${i}_DESC,品质${i},1\n`
  ).join("") +
  "10,ITEM_QUALITY1_DESC_EXTRA,错误,1\n11,ITEM_QUALITY10_DESC,忽略,1\n12,COLORBLIND_ITEM_QUALITY,无关,1\n"

function labelSource(
  overrides: Partial<Record<LabelTable, string>> = {}
): LabelSource {
  const csv = {
    ItemClass: classLabels,
    ItemSubClass: subclassLabels,
    GlobalStrings: qualityLabels,
    ...overrides,
  }
  return async function* (table) {
    const bytes = Buffer.from(csv[table])
    for (let offset = 0; offset < bytes.length; offset += 11)
      yield bytes.subarray(offset, offset + 11)
  }
}

test("label parser uses game IDs, composite subclasses, sentinel and exact quality keys", async () => {
  const labels = await collectLabels(labelSource())
  assert.deepEqual(labels.classes, [
    { classId: 0, name: "消耗品" },
    { classId: 2, name: "武器" },
    { classId: 3, name: "宝石" },
  ])
  assert.deepEqual(labels.subclasses, [
    { classId: 0, subclassId: 0, name: "其他" },
    { classId: 2, subclassId: 0, name: "单手斧" },
    { classId: 2, subclassId: 1, name: "双手斧" },
  ])
  assert.deepEqual(
    labels.qualities,
    Array.from({ length: 9 }, (_, qualityId) => ({
      qualityId,
      name: `品质${qualityId}`,
    }))
  )
  const classic = await collectLabels(
    labelSource({ ItemClass: classLabels.replace("宝石", "Jewelry(OBSOLETE)") })
  )
  assert.equal(
    classic.classes.find((row) => row.classId === 3)?.name,
    "Jewelry(OBSOLETE)"
  )
  const quoted = await collectLabels(
    labelSource({ ItemClass: classLabels.replace("宝石", '"宝石,饰品"') })
  )
  assert.equal(
    quoted.classes.find((row) => row.classId === 3)?.name,
    "宝石,饰品"
  )
})

test("label parser rejects duplicate headers and keys, invalid names and incomplete quality tags", async () => {
  const invalid: [Partial<Record<LabelTable, string>>, RegExp][] = [
    [
      { ItemClass: "ClassID,ClassID,ClassName_lang\n0,1,重复\n" },
      /Invalid ItemClass header/,
    ],
    [{ ItemClass: classLabels + "55,重复,0\n" }, /Duplicate ItemClass/],
    [
      { ItemClass: classLabels.replace("消耗品", " ") },
      /Invalid ClassName_lang/,
    ],
    [{ ItemClass: classLabels + "55,负数,-1\n" }, /Invalid ClassID/],
    [{ ItemClass: classLabels + "55,越界,4294967296\n" }, /Invalid ClassID/],
    [{ ItemClass: classLabels + "55,\uFFFD,4\n" }, /Invalid ClassName_lang/],
    [
      { ItemSubClass: subclassLabels + "重复,,5,2,0\n" },
      /Duplicate ItemSubClass/,
    ],
    [
      { ItemSubClass: subclassLabels.replace("NewItem", "错误哨兵") },
      /Invalid SubClassID/,
    ],
    [
      { ItemSubClass: subclassLabels.replace("其他,,2", ",,2") },
      /Invalid DisplayName_lang/,
    ],
    [
      {
        ItemSubClass:
          "ClassID,SubClassID,DisplayName_lang,VerboseName_lang\n0,-1,NewItem,\n",
      },
      /Empty item class or subclass/,
    ],
    [
      { GlobalStrings: qualityLabels + "13,ITEM_QUALITY0_DESC,重复,1\n" },
      /Duplicate GlobalStrings/,
    ],
    [
      {
        GlobalStrings: qualityLabels.replace(
          "ITEM_QUALITY0_DESC,",
          "ITEM_QUALITY0_DESC_EXTRA,"
        ),
      },
      /Incomplete item quality/,
    ],
    [
      { GlobalStrings: qualityLabels.replace("品质0", " ") },
      /Invalid TagText_lang/,
    ],
  ]
  for (const [override, reason] of invalid)
    await assert.rejects(collectLabels(labelSource(override)), reason)
})

test("isolated label sync pins product and build, replaces atomically and rolls back on failure", async (t) => {
  const { pool } = openDatabase()
  try {
    const conn = await pool.getConnection()
    const other = await pool.getConnection()
    try {
      // All queried/written catalog tables are connection-local MySQL temporary tables.
      // CREATE ... LIKE copies only schema, never any real published rows.
      for (const table of [
        "game_builds",
        "sync_runs",
        "game_releases",
        "game_item_classes",
        "game_item_subclasses",
        "game_item_qualities",
      ]) {
        await conn.query(`CREATE TEMPORARY TABLE tmp_${table} LIKE ${table}`)
        await conn.query(`ALTER TABLE tmp_${table} RENAME TO ${table}`)
      }
      await conn.query(
        "INSERT INTO game_builds(id,product,version) VALUES (71,'wow','1.0.0.1'),(72,'wowf','1.0.0.2'),(73,'wow','1.0.0.3')"
      )
      await conn.query(
        "INSERT INTO sync_runs(id,build_id,product,locale,status) VALUES (401,71,'wow','zhCN','ready'),(402,72,'wowf','zhCN','ready'),(403,73,'wow','zhCN','ready')"
      )
      await conn.query(
        "INSERT INTO game_releases(product,locale,run_id) VALUES ('wow','zhCN',401),('wowf','zhCN',402)"
      )
      await conn.query(
        "INSERT INTO game_item_classes VALUES (401,'zhCN',0,'旧名称'),(402,'zhCN',0,'其他产品'),(403,'zhCN',0,'其他批次')"
      )
      await conn.query(
        "INSERT INTO game_item_subclasses VALUES (401,'zhCN',0,0,'旧子类'),(402,'zhCN',0,0,'其他产品子类')"
      )
      await conn.query(
        "INSERT INTO game_item_qualities VALUES (401,'zhCN',0,'旧品质'),(402,'zhCN',0,'其他产品品质')"
      )
      const download = labelSource()
      const requested: [LabelTable, string][] = []
      const result = await syncLabels(conn, async function* (table, version) {
        requested.push([table, version])
        if (table === "ItemClass") {
          await assert.rejects(
            locked(other, async () => {}, "wow"),
            /Another sync/
          )
          assert.equal(await locked(other, async () => 42, "wowf"), 42)
        }
        yield* download(table)
      })
      assert.deepEqual(result, {
        product: "wow",
        locale: "zhCN",
        runId: 401,
        version: "1.0.0.1",
        classes: 3,
        subclasses: 3,
        qualities: 9,
      })
      assert.deepEqual(requested, [
        ["ItemClass", "1.0.0.1"],
        ["ItemSubClass", "1.0.0.1"],
        ["GlobalStrings", "1.0.0.1"],
      ])
      const snapshot = async () => {
        const [classes] = await conn.query<RowDataPacket[]>(
          "SELECT run_id,locale,class_id,name FROM game_item_classes ORDER BY run_id,locale,class_id"
        )
        const [subclasses] = await conn.query<RowDataPacket[]>(
          "SELECT run_id,locale,class_id,subclass_id,name FROM game_item_subclasses ORDER BY run_id,locale,class_id,subclass_id"
        )
        const [qualities] = await conn.query<RowDataPacket[]>(
          "SELECT run_id,locale,quality_id,name FROM game_item_qualities ORDER BY run_id,locale,quality_id"
        )
        return { classes, subclasses, qualities }
      }
      const ready = await snapshot()
      assert.equal(
        ready.classes.find((r) => r.run_id === 401 && r.class_id === 0)?.name,
        "消耗品"
      )
      assert.equal(
        ready.classes.find((r) => r.run_id === 402)?.name,
        "其他产品"
      )
      assert.equal(
        ready.classes.find((r) => r.run_id === 403)?.name,
        "其他批次"
      )
      assert.equal(
        ready.subclasses.find((r) => r.run_id === 402)?.name,
        "其他产品子类"
      )
      assert.equal(
        ready.qualities.find((r) => r.run_id === 402)?.name,
        "其他产品品质"
      )
      await assert.rejects(
        syncLabels(
          conn,
          labelSource({ ItemClass: classLabels.replace("消耗品", " ") })
        ),
        /Invalid ClassName_lang/
      )
      assert.deepEqual(await snapshot(), ready)
      // Inject a failure only after actual temporary-table class/subclass writes.
      const original = conn.execute.bind(conn)
      const fault = t.mock.method(
        conn,
        "execute",
        async (sql: string, values?: (string | number)[]) => {
          if (sql.startsWith("INSERT INTO game_item_qualities"))
            throw new Error("Forced label write failure")
          return original(sql, values)
        }
      )
      try {
        await assert.rejects(
          syncLabels(
            conn,
            labelSource({
              ItemClass: classLabels.replace("消耗品", "更改"),
              ItemSubClass: subclassLabels.replace("其他", "更改子类"),
            })
          ),
          /Forced label write failure/
        )
      } finally {
        fault.mock.restore()
      }
      assert.deepEqual(await snapshot(), ready)
      // Simulate a direct release pointer change during download, bypassing the advisory lock.
      await assert.rejects(
        syncLabels(conn, async function* (table) {
          if (table === "ItemClass")
            await conn.query(
              "UPDATE game_releases SET run_id=403 WHERE product='wow' AND locale='zhCN'"
            )
          yield* download(table)
        }),
        /Active release changed/
      )
      assert.deepEqual(await snapshot(), ready)
      assert.equal(await current(conn), 403)
      assert.equal(await current(conn, "wowf"), 402)
      await assert.rejects(
        syncLabels(
          conn,
          async function* () {
            throw new Error("Source unexpectedly called")
          },
          "wow_classic"
        ),
        /No ready published release/
      )
    } finally {
      conn.destroy()
      other.release()
    }
  } finally {
    await pool.end()
  }
})
