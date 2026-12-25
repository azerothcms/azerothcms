import "@workspace/database/env"
import { openDatabase, type RowDataPacket } from "@workspace/database"
import { isProduct, type Product } from "@workspace/database/products"
import { test } from "node:test"
import assert from "node:assert/strict"
import { collect, type Source, type Item } from "./parse.ts"
import {
  current,
  ingest,
  publish,
  locked,
  syncLabels,
  syncDetails,
} from "./store.ts"
import { collectLabels, type LabelSource } from "./labels.ts"
import { collectDetails, type DetailRow, type DetailSource } from "./details.ts"
import {
  latest,
  validateBuild,
  versionOf,
  streamDownload,
  type LabelTable,
} from "./wago.ts"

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

test("Wago build discovery validates latest and explicit build membership for six supported products only", async (t) => {
  const titan = "3.80.2.71312"
  const anniversary = "2.5.6.71321"
  const catalogue = {
    wow: [{ product: "wow", version: "1.0.0.1" }],
    wowf: [{ product: "wowf", version: "1.0.0.2" }],
    wow_classic: [{ product: "wow", version: "1.0.0.1" }],
    wow_classic_titan: [{ product: "wow_classic_titan", version: titan }],
    wow_anniversary: [{ product: "wow_anniversary", version: anniversary }],
    // Wago can list an identical build in distinct channels. PTR stays unsupported.
    wow_classic_era_ptr: [
      { product: "wow_classic_era_ptr", version: anniversary },
    ],
  }
  const responses: [string, unknown][] = [
    ["/api/builds/wow/latest", { product: "wow", version: "1.0.0.1" }],
    ["/api/builds", catalogue],
    ["/api/builds/wowf/latest", { product: "wowf", version: "1.0.0.2" }],
    ["/api/builds", catalogue],
    [
      "/api/builds/wow_classic_titan/latest",
      { product: "wow_classic_titan", version: titan },
    ],
    ["/api/builds", catalogue],
    [
      "/api/builds/wow_anniversary/latest",
      { product: "wow_anniversary", version: anniversary },
    ],
    ["/api/builds", catalogue],
    ["/api/builds/wowf/latest", { product: "wow", version: "1.0.0.1" }],
    ["/api/builds/wowf/latest", { product: "wowf", version: "bad" }],
    // Latest says anniversary but grouped membership has only its PTR sibling.
    [
      "/api/builds/wow_anniversary/latest",
      { product: "wow_anniversary", version: anniversary },
    ],
    ["/api/builds", { ...catalogue, wow_anniversary: [] }],
    ["/api/builds", catalogue],
    ["/api/builds", catalogue],
    ["/api/builds", catalogue],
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
  assert.equal(await latest("wow_classic_titan"), titan)
  assert.equal(await latest("wow_anniversary"), anniversary)
  await assert.rejects(latest("wowf"), /Unexpected Wago product/)
  await assert.rejects(latest("wowf"), /Invalid Wago build/)
  await assert.rejects(latest("wow_anniversary"), /does not belong/)
  assert.equal(await validateBuild("1.0.0.2", "wowf"), "1.0.0.2")
  await assert.rejects(validateBuild("1.0.0.1", "wowf"), /does not belong/)
  await assert.rejects(
    validateBuild("1.0.0.1", "wow_classic"),
    /does not belong/
  )
  assert.equal(await validateBuild(titan, "wow_classic_titan"), titan)
  assert.equal(await validateBuild(anniversary, "wow_anniversary"), anniversary)
  await assert.rejects(
    validateBuild(anniversary, "wow_classic_titan"),
    /does not belong/
  )
  assert.equal(isProduct("wow_classic_era_ptr"), false)
  const ptr = "wow_classic_era_ptr" as Product
  await assert.rejects(latest(ptr), /Invalid Wago product/)
  await assert.rejects(validateBuild(anniversary, ptr), /Invalid Wago product/)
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
const inventorySuffixes = [
  "HEAD",
  "NECK",
  "SHOULDER",
  "BODY",
  "CHEST",
  "WAIST",
  "LEGS",
  "FEET",
  "WRIST",
  "HAND",
  "FINGER",
  "TRINKET",
  "WEAPON",
  "SHIELD",
  "RANGED",
  "CLOAK",
  "2HWEAPON",
  "BAG",
  "TABARD",
  "ROBE",
  "WEAPONMAINHAND",
  "WEAPONOFFHAND",
  "HOLDABLE",
  "AMMO",
  "THROWN",
  "RANGEDRIGHT",
  "QUIVER",
  "RELIC",
]
const bindingTags = [
  "ITEM_BIND_ON_PICKUP",
  "ITEM_BIND_ON_EQUIP",
  "ITEM_BIND_ON_USE",
  "ITEM_BIND_QUEST",
]
const bindingNames = ["拾取后绑定", "装备后绑定", "使用后绑定", "任务物品"]
const extraLabels =
  inventorySuffixes
    .map(
      (suffix, i) =>
        i + 100 + ",INVTYPE_" + suffix + ",slotLabel-" + (i + 1) + ",1\n"
    )
    .join("") +
  bindingTags
    .map((tag, i) => i + 200 + "," + tag + "," + bindingNames[i] + ",1\n")
    .join("") +
  "300,INVTYPE_WEAPONMAINHAND_PET,ignored,1\n301,INVTYPE_HANDS,ignored,1\n302,ITEM_SOULBOUND,ignored,1\n"

const qualityLabels =
  "ID,BaseTag,TagText_lang,Flags\n" +
  Array.from(
    { length: 9 },
    (_, i) => `${i + 1},ITEM_QUALITY${i}_DESC,品质${i},1\n`
  ).join("") +
  "10,ITEM_QUALITY1_DESC_EXTRA,错误,1\n11,ITEM_QUALITY10_DESC,忽略,1\n12,COLORBLIND_ITEM_QUALITY,无关,1\n"

const globalLabels = qualityLabels + extraLabels

function labelSource(
  overrides: Partial<Record<LabelTable, string>> = {}
): LabelSource {
  const csv = {
    ItemClass: classLabels,
    ItemSubClass: subclassLabels,
    GlobalStrings: globalLabels,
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
  assert.deepEqual(
    labels.inventoryTypes,
    inventorySuffixes.map((_, i) => ({
      inventoryType: i + 1,
      name: "slotLabel-" + (i + 1),
    }))
  )
  assert.deepEqual(
    labels.bindTypes,
    bindingNames.map((name, i) => ({ bonding: i + 1, name }))
  )
  const localized = await collectLabels(
    labelSource({
      GlobalStrings: globalLabels.replace(
        "INVTYPE_FEET,slotLabel-8",
        "INVTYPE_FEET,脚部"
      ),
    })
  )
  assert.equal(
    localized.inventoryTypes.find((row) => row.inventoryType === 8)?.name,
    "脚部"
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
      { GlobalStrings: globalLabels + "13,ITEM_QUALITY0_DESC,重复,1\n" },
      /Duplicate GlobalStrings/,
    ],
    [
      {
        GlobalStrings: globalLabels.replace(
          "ITEM_QUALITY0_DESC,",
          "ITEM_QUALITY0_DESC_EXTRA,"
        ),
      },
      /Incomplete item quality/,
    ],
    [
      { GlobalStrings: globalLabels.replace("品质0", " ") },
      /Invalid TagText_lang/,
    ],
  ]
  invalid.push(
    [
      {
        GlobalStrings: globalLabels.replace("INVTYPE_HAND,", "INVTYPE_HANDS,"),
      },
      /Incomplete item inventory/,
    ],
    [
      {
        GlobalStrings: globalLabels.replace(
          "ITEM_BIND_ON_USE,",
          "ITEM_BIND_ON_USE_EXTRA,"
        ),
      },
      /Incomplete item bind/,
    ],
    [
      { GlobalStrings: globalLabels + "400,INVTYPE_HEAD,duplicate,1\n" },
      /Duplicate GlobalStrings/,
    ],
    [
      { GlobalStrings: globalLabels + "400,ITEM_BIND_QUEST,duplicate,1\n" },
      /Duplicate GlobalStrings/,
    ],
    [
      {
        GlobalStrings: globalLabels.replace(
          "INVTYPE_FEET,slotLabel-8",
          "INVTYPE_FEET, "
        ),
      },
      /Invalid TagText_lang/,
    ]
  )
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
        "game_item_inventory_types",
        "game_item_bind_types",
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
      await conn.query(
        "INSERT INTO game_item_inventory_types VALUES (401,'zhCN',1,'old-slot'),(402,'zhCN',1,'other-slot'),(403,'zhCN',1,'old-run-slot')"
      )
      await conn.query(
        "INSERT INTO game_item_bind_types VALUES (401,'zhCN',2,'old-binding'),(402,'zhCN',2,'other-binding'),(403,'zhCN',2,'old-run-binding')"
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
        inventoryTypes: 28,
        bindTypes: 4,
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
        const [inventoryTypes] = await conn.query<RowDataPacket[]>(
          "SELECT run_id,locale,inventory_type,name FROM game_item_inventory_types ORDER BY run_id,locale,inventory_type"
        )
        const [bindTypes] = await conn.query<RowDataPacket[]>(
          "SELECT run_id,locale,bonding,name FROM game_item_bind_types ORDER BY run_id,locale,bonding"
        )
        return { classes, subclasses, qualities, inventoryTypes, bindTypes }
      }
      const ready = await snapshot()
      assert.equal(
        ready.inventoryTypes.filter((r) => r.run_id === 401).length,
        28
      )
      assert.equal(ready.bindTypes.filter((r) => r.run_id === 401).length, 4)
      assert.equal(
        ready.inventoryTypes.find(
          (r) => r.run_id === 401 && r.inventory_type === 21
        )?.name,
        "slotLabel-21"
      )
      assert.equal(
        ready.bindTypes.find((r) => r.run_id === 401 && r.bonding === 2)?.name,
        "装备后绑定"
      )
      assert.equal(
        ready.inventoryTypes.find((r) => r.run_id === 402)?.name,
        "other-slot"
      )
      assert.equal(
        ready.bindTypes.find((r) => r.run_id === 402)?.name,
        "other-binding"
      )
      assert.equal(
        ready.inventoryTypes.find((r) => r.run_id === 403)?.name,
        "old-run-slot"
      )
      assert.equal(
        ready.bindTypes.find((r) => r.run_id === 403)?.name,
        "old-run-binding"
      )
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
      // Inject a failure after writes to the first four temporary dictionaries.
      const original = conn.execute.bind(conn)
      const fault = t.mock.method(
        conn,
        "execute",
        async (sql: string, values?: (string | number)[]) => {
          if (sql.startsWith("INSERT INTO game_item_bind_types"))
            throw new Error("Forced label write failure")
          return original(sql, values)
        }
      )
      try {
        await assert.rejects(
          syncLabels(
            conn,
            labelSource({
              GlobalStrings: globalLabels.replace(
                "INVTYPE_HEAD,slotLabel-1",
                "INVTYPE_HEAD,changed-head"
              ),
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

const damageKeys = [
  ...Array.from({ length: 5 }, (_, i) => "MinDamage_" + i),
  ...Array.from({ length: 5 }, (_, i) => "MaxDamage_" + i),
]
const detailHeaders = [
  "ID",
  "Display_lang",
  "OverallQualityID",
  "ItemLevel",
  "InventoryType",
  "RequiredLevel",
  "Stackable",
  "MaxCount",
  "BuyPrice",
  "SellPrice",
  "VendorStackCount",
  "MaxDurability",
  "ItemDelay",
  "Description_lang",
  "Bonding",
  "DamageType",
  ...damageKeys,
]
const detail25 = {
  ID: "25",
  Display_lang: "破损的短剑",
  OverallQualityID: "1",
  ItemLevel: "1",
  InventoryType: "21",
  RequiredLevel: "1",
  Stackable: "1",
  MaxCount: "0",
  BuyPrice: "18",
  SellPrice: "3",
  VendorStackCount: "1",
  MaxDurability: "",
  ItemDelay: "2600",
  Description_lang: "",
  Bonding: "2",
  DamageType: "0",
  MinDamage_0: "1",
  MinDamage_1: "0",
  MinDamage_2: "0",
  MinDamage_3: "0",
  MinDamage_4: "0",
  MaxDamage_0: "3",
  MaxDamage_1: "0",
  MaxDamage_2: "0",
  MaxDamage_3: "0",
  MaxDamage_4: "0",
}
const detail35 = {
  ...detail25,
  ID: "35",
  Display_lang: "弯曲的法杖",
  OverallQualityID: "",
  ItemLevel: "0",
  InventoryType: "0",
  RequiredLevel: "-1",
  Stackable: "-1",
  MaxCount: "-1",
  BuyPrice: "0",
  SellPrice: "0",
  VendorStackCount: "",
  ItemDelay: "0",
  Bonding: "0",
  Description_lang: '测试说明,第二行\n带"引号"',
}
const unmatchedDetail = { ID: "37", Display_lang: "" }

async function* detailBytes(
  rows: Record<string, string>[],
  headers = detailHeaders
): DetailSource {
  const quote = (text: string) => '"' + text.replaceAll('"', '""') + '"'
  const data = Buffer.from(
    "\ufeff" +
      headers.join(",") +
      "\n" +
      rows
        .map((row) => headers.map((key) => quote(row[key] ?? "")).join(","))
        .join("\n") +
      "\n"
  )
  for (let offset = 0; offset < data.length; offset += 13)
    yield data.subarray(offset, offset + 13)
}

test("detail parser preserves signed values, unsigned bounds, missing and empty descriptions", async () => {
  const rows: DetailRow[] = []
  const exact = {
    ...detail35,
    RequiredLevel: "-128",
    Stackable: "-2147483648",
    MaxCount: "2147483647",
    BuyPrice: "4294967295",
    VendorStackCount: "0",
    MaxDurability: "20",
    ItemDelay: "65535",
  }
  assert.equal(
    await collectDetails(
      detailBytes([detail25, exact, unmatchedDetail]),
      3,
      async (batch) => {
        rows.push(...batch)
      }
    ),
    3
  )
  assert.deepEqual(rows[0], {
    id: 25,
    name: "破损的短剑",
    quality: 1,
    level: 1,
    slot: 21,
    requiredLevel: 1,
    stackable: 1,
    maxCount: 0,
    buyPrice: 18,
    sellPrice: 3,
    vendorStackCount: 1,
    maxDurability: null,
    itemDelay: 2600,
    description: "",
    bonding: 2,
    damageType: 0,
    minDamage: [1, 0, 0, 0, 0],
    maxDamage: [3, 0, 0, 0, 0],
  })
  assert.deepEqual(rows[1], {
    id: 35,
    name: "弯曲的法杖",
    quality: null,
    level: 0,
    slot: 0,
    requiredLevel: -128,
    stackable: -2147483648,
    maxCount: 2147483647,
    buyPrice: 4294967295,
    sellPrice: 0,
    vendorStackCount: 0,
    maxDurability: 20,
    itemDelay: 65535,
    description: detail35.Description_lang,
    bonding: 0,
    damageType: 0,
    minDamage: [1, 0, 0, 0, 0],
    maxDamage: [3, 0, 0, 0, 0],
  })
  assert.equal(rows[2]?.name, "")
  const minimal: DetailRow[] = []
  await collectDetails(
    detailBytes([detail25], ["ID", "Display_lang"]),
    1,
    async (batch) => {
      minimal.push(...batch)
    }
  )
  assert.deepEqual(minimal[0], {
    id: 25,
    name: "破损的短剑",
    quality: null,
    level: null,
    slot: null,
    requiredLevel: null,
    stackable: null,
    maxCount: null,
    buyPrice: null,
    sellPrice: null,
    vendorStackCount: null,
    maxDurability: null,
    itemDelay: null,
    description: null,
    bonding: null,
    damageType: null,
    minDamage: [null, null, null, null, null],
    maxDamage: [null, null, null, null, null],
  })
})

test("direct damage preserves raw u16 pairs, absent group and null distinct from zero", async () => {
  const rows: DetailRow[] = []
  await collectDetails(
    detailBytes([
      {
        ...detail25,
        Bonding: "255",
        DamageType: "255",
        MinDamage_0: "65535",
        MaxDamage_0: "65535",
        MinDamage_1: "",
        MaxDamage_1: "",
      },
    ]),
    1,
    async (batch) => {
      rows.push(...batch)
    }
  )
  assert.equal(rows[0]?.bonding, 255)
  assert.equal(rows[0]?.damageType, 255)
  assert.deepEqual(rows[0]?.minDamage, [65535, null, 0, 0, 0])
  assert.deepEqual(rows[0]?.maxDamage, [65535, null, 0, 0, 0])
  const absent: DetailRow[] = []
  await collectDetails(
    detailBytes(
      [detail25],
      detailHeaders.filter((h) => !damageKeys.includes(h))
    ),
    1,
    async (batch) => {
      absent.push(...batch)
    }
  )
  assert.deepEqual(absent[0]?.minDamage, [null, null, null, null, null])
  assert.deepEqual(absent[0]?.maxDamage, [null, null, null, null, null])
  assert.equal(absent[0]?.damageType, 0)
  await assert.rejects(
    collectDetails(
      detailBytes(
        [detail25],
        detailHeaders.filter((h) => h !== "MaxDamage_4")
      ),
      1,
      async () => {}
    ),
    /Incomplete ItemSparse damage columns/
  )
  await assert.rejects(
    collectDetails(
      detailBytes([detail25], [...detailHeaders, "MinDamage_0"]),
      1,
      async () => {}
    ),
    /Invalid ItemSparse header/
  )
})

test("direct damage keeps ID1117 reversed and one-sided raw values without fixing them", async () => {
  const rows: DetailRow[] = []
  await collectDetails(
    detailBytes([
      {
        ...detail25,
        ID: "1117",
        Display_lang: "Monster - Item, Fishing Pole",
        MinDamage_0: "1",
        MaxDamage_0: "0",
      },
      {
        ...detail35,
        MinDamage_0: "",
        MaxDamage_0: "7",
        MinDamage_1: "5",
        MaxDamage_1: "",
      },
    ]),
    2,
    async (batch) => {
      rows.push(...batch)
    }
  )
  assert.equal(rows[0]?.id, 1117)
  assert.deepEqual(rows[0]?.minDamage, [1, 0, 0, 0, 0])
  assert.deepEqual(rows[0]?.maxDamage, [0, 0, 0, 0, 0])
  assert.deepEqual(rows[1]?.minDamage, [null, 5, 0, 0, 0])
  assert.deepEqual(rows[1]?.maxDamage, [7, null, 0, 0, 0])
})

test("detail parser fails on count, duplicate IDs/headers, malformed UTF-8 and exact numeric bounds", async () => {
  const invalid: [Record<string, string>, RegExp][] = [
    [{ ID: "0" }, /Invalid ID/],
    [{ ID: "4294967296" }, /Invalid ID/],
    [{ RequiredLevel: "-129" }, /Invalid RequiredLevel/],
    [{ RequiredLevel: "128" }, /Invalid RequiredLevel/],
    [{ Stackable: "2147483648" }, /Invalid Stackable/],
    [{ MaxCount: "-2147483649" }, /Invalid MaxCount/],
    [{ BuyPrice: "-1" }, /Invalid BuyPrice/],
    [{ SellPrice: "4294967296" }, /Invalid SellPrice/],
    [{ VendorStackCount: "1e2" }, /Invalid VendorStackCount/],
    [{ MaxDurability: "1.5" }, /Invalid MaxDurability/],
    [{ ItemDelay: "65536" }, /Invalid ItemDelay/],
    [{ ItemDelay: "+1" }, /Invalid ItemDelay/],
    [{ Bonding: "256" }, /Invalid Bonding/],
    [{ DamageType: "-1" }, /Invalid DamageType/],
    [{ MinDamage_0: "-1" }, /Invalid MinDamage_0/],
    [{ MaxDamage_0: "65536" }, /Invalid MaxDamage_0/],
    [{ OverallQualityID: "-1" }, /Invalid OverallQualityID/],
    [{ Display_lang: "\uFFFD" }, /Invalid name/],
    [{ Description_lang: "文".repeat(5462) }, /Invalid Description_lang/],
    [{ Description_lang: "\u0000" }, /Invalid Description_lang/],
  ]
  for (const [override, error] of invalid)
    await assert.rejects(
      collectDetails(
        detailBytes([{ ...detail25, ...override }]),
        1,
        async () => {}
      ),
      error
    )
  await assert.rejects(
    collectDetails(detailBytes([detail25, detail25]), 2, async () => {}),
    /Duplicate ItemSparse ID/
  )
  await assert.rejects(
    collectDetails(
      detailBytes([detail25], [...detailHeaders, "BuyPrice"]),
      1,
      async () => {}
    ),
    /Invalid ItemSparse header/
  )
  await assert.rejects(
    collectDetails(detailBytes([detail25], ["ID"]), 1, async () => {}),
    /Invalid ItemSparse header/
  )
  await assert.rejects(
    collectDetails(detailBytes([detail25]), 2, async () => {}),
    /source row count changed/
  )
  await assert.rejects(
    collectDetails(detailBytes([detail25, detail35]), 1, async () => {}),
    /source row count changed/
  )
  async function* malformed() {
    yield Buffer.from("ID,Display_lang\n25,")
    yield Uint8Array.of(255)
    yield Buffer.from("\n")
  }
  await assert.rejects(
    collectDetails(malformed(), 1, async () => {}),
    /utf-8/i
  )
  let batches = 0
  await assert.rejects(
    collectDetails(
      detailBytes(
        Array.from({ length: 250 }, (_, i) => ({
          ...detail25,
          ID: String(i + 1),
        }))
      ),
      251,
      async (batch) => {
        assert.equal(batch.length, 250)
        batches++
      }
    ),
    /source row count changed/
  )
  assert.equal(batches, 1)
})

test("detail download is pinned, streams directly, and never retries an interrupted body", async (t) => {
  let calls = 0
  t.mock.method(globalThis, "fetch", async (input: unknown) => {
    calls++
    assert.equal(
      String(input),
      "https://wago.tools/db2/ItemSparse/csv?build=1.0.0.1&locale=zhCN"
    )
    if (calls === 1)
      return new Response("ID,Display_lang\n25,Name\n", {
        headers: { "Content-Type": "text/csv; charset=utf-8" },
      })
    if (calls === 2)
      return new Response("not CSV", {
        headers: { "Content-Type": "text/html" },
      })
    let first = true
    return new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          if (first) {
            first = false
            controller.enqueue(Buffer.from("ID,Display_lang\n"))
          } else controller.error(new Error("Interrupted body"))
        },
      }),
      { headers: { "Content-Type": "text/csv" } }
    )
  })
  const consume = async () => {
    const chunks = []
    for await (const chunk of streamDownload("ItemSparse", "1.0.0.1"))
      chunks.push(chunk)
    return Buffer.concat(chunks).toString()
  }
  assert.equal(await consume(), "ID,Display_lang\n25,Name\n")
  await assert.rejects(consume(), /Expected Wago CSV/)
  await assert.rejects(consume(), /Interrupted body/)
  assert.equal(calls, 3)
})

test("isolated detail sync matches immutable published items, skips unmatched sparse rows and rolls back", async (t) => {
  const { pool } = openDatabase()
  try {
    const conn = await pool.getConnection()
    const other = await pool.getConnection()
    try {
      // Every queried/written catalog table is a connection-local temporary copy of the schema.
      for (const table of [
        "game_builds",
        "sync_runs",
        "game_releases",
        "game_items",
        "game_item_locales",
        "game_item_details",
      ]) {
        await conn.query(`CREATE TEMPORARY TABLE tmp_${table} LIKE ${table}`)
        await conn.query(`ALTER TABLE tmp_${table} RENAME TO ${table}`)
      }
      await conn.query(
        "INSERT INTO game_builds(id,product,version) VALUES (71,'wow','1.0.0.1'),(72,'wowf','1.0.0.2'),(73,'wow','1.0.0.3')"
      )
      await conn.query(
        "INSERT INTO sync_runs(id,build_id,product,locale,status,item_rows,sparse_rows,matched_rows) VALUES (401,71,'wow','zhCN','ready',2,3,2),(402,72,'wowf','zhCN','ready',1,1,1),(403,73,'wow','zhCN','ready',1,1,1)"
      )
      await conn.query(
        "INSERT INTO game_releases(product,locale,run_id) VALUES ('wow','zhCN',401),('wowf','zhCN',402)"
      )
      await conn.query(
        "INSERT INTO game_items(run_id,item_id,quality_id,base_item_level,inventory_type) VALUES (401,25,1,1,21),(401,35,NULL,0,0),(402,25,1,2,21),(403,25,1,3,21)"
      )
      await conn.query(
        "INSERT INTO game_item_locales(run_id,locale,item_id,name) VALUES (401,'zhCN',25,'破损的短剑'),(401,'zhCN',35,'弯曲的法杖'),(402,'zhCN',25,'时光服'),(403,'zhCN',25,'其他批次')"
      )
      await conn.query(
        "INSERT INTO game_item_details(run_id,locale,item_id,buy_price,description) VALUES (401,'zhCN',25,777,'旧值'),(402,'zhCN',25,888,'其他产品'),(403,'zhCN',25,999,'其他批次')"
      )
      const fixture = [
        detail25,
        {
          ...detail35,
          MinDamage_0: "1",
          MaxDamage_0: "0",
          MinDamage_1: "",
          MaxDamage_1: "7",
        },
        unmatchedDetail,
      ]
      const output = await syncDetails(conn, async function* (version) {
        assert.equal(version, "1.0.0.1")
        await assert.rejects(
          locked(other, async () => {}, "wow"),
          /Another sync/
        )
        assert.equal(await locked(other, async () => 42, "wowf"), 42)
        yield* detailBytes(fixture)
      })
      assert.deepEqual(output, {
        product: "wow",
        locale: "zhCN",
        runId: 401,
        version: "1.0.0.1",
        sourceRows: 3,
        matchedRows: 2,
      })
      const snapshot = async () => {
        const [rows] = await conn.query<RowDataPacket[]>(
          "SELECT * FROM game_item_details ORDER BY run_id,locale,item_id"
        )
        return rows
      }
      const good = await snapshot()
      assert.equal(good.length, 4)
      const first = good.find((r) => r.run_id === 401 && r.item_id === 25)
      assert.equal(first?.buy_price, 18)
      assert.equal(first?.description, "")
      assert.equal(first?.max_durability, null)
      assert.equal(first?.bonding, 2)
      assert.equal(first?.damage_type, 0)
      assert.equal(first?.min_damage_0, 1)
      assert.equal(first?.max_damage_0, 3)
      assert.equal(first?.min_damage_4, 0)
      assert.equal(first?.max_damage_4, 0)
      const second = good.find((r) => r.run_id === 401 && r.item_id === 35)
      assert.equal(second?.required_level, -1)
      assert.equal(second?.stackable, -1)
      assert.equal(second?.buy_price, 0)
      assert.equal(second?.bonding, 0)
      assert.equal(second?.min_damage_0, 1)
      assert.equal(second?.max_damage_0, 0)
      assert.equal(second?.min_damage_1, null)
      assert.equal(second?.max_damage_1, 7)
      assert.equal(second?.description, detail35.Description_lang)
      assert.equal(good.find((r) => r.run_id === 402)?.description, "其他产品")
      assert.equal(good.find((r) => r.run_id === 403)?.description, "其他批次")
      const rejected: [Record<string, string>[], RegExp][] = [
        [[detail25, detail35], /source row count changed/],
        [[detail25, detail35, detail35], /Duplicate ItemSparse ID/],
        [
          [
            { ...detail25, Display_lang: "不同名称" },
            detail35,
            unmatchedDetail,
          ],
          /identity changed/,
        ],
        [
          [{ ...detail25, OverallQualityID: "0" }, detail35, unmatchedDetail],
          /identity changed/,
        ],
        [
          [{ ...detail25, ItemLevel: "2" }, detail35, unmatchedDetail],
          /identity changed/,
        ],
        [
          [{ ...detail25, InventoryType: "0" }, detail35, unmatchedDetail],
          /identity changed/,
        ],
        [
          [{ ...detail25, MinDamage_0: "65536" }, detail35, unmatchedDetail],
          /Invalid MinDamage_0/,
        ],
        [
          [{ ...detail25, BuyPrice: "-1" }, detail35, unmatchedDetail],
          /Invalid BuyPrice/,
        ],
        [
          [detail25, { ID: "36", Display_lang: "未导入" }, unmatchedDetail],
          /Matched item detail count changed/,
        ],
      ]
      for (const [rows, reason] of rejected) {
        await assert.rejects(
          syncDetails(conn, () => detailBytes(rows)),
          reason
        )
        assert.deepEqual(await snapshot(), good)
      }
      // Execute the insert and then inject failure, proving real temporary-table rollback.
      const original = conn.execute.bind(conn)
      const fault = t.mock.method(
        conn,
        "execute",
        async (sql: string, values?: (number | string | null)[]) => {
          const result = await original(sql, values)
          if (sql.startsWith("INSERT INTO game_item_details"))
            throw new Error("Forced detail write failure")
          return result
        }
      )
      try {
        await assert.rejects(
          syncDetails(conn, () =>
            detailBytes([
              {
                ...detail25,
                BuyPrice: "88",
                Bonding: "0",
                MinDamage_0: "2",
                MaxDamage_0: "5",
              },
              detail35,
              unmatchedDetail,
            ])
          ),
          /Forced detail write failure/
        )
      } finally {
        fault.mock.restore()
      }
      assert.deepEqual(await snapshot(), good)
      await assert.rejects(
        syncDetails(conn, async function* () {
          await conn.query(
            "UPDATE game_releases SET run_id=403 WHERE product='wow' AND locale='zhCN'"
          )
          yield* detailBytes(fixture)
        }),
        /Active release changed/
      )
      assert.deepEqual(await snapshot(), good)
      assert.equal(await current(conn), 401)
      assert.equal(await current(conn, "wowf"), 402)
      await assert.rejects(
        syncDetails(
          conn,
          async function* () {
            throw Error("Source called")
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

test("isolated new live products ingest, publish, labels and details without cross-product mixing", async () => {
  const { pool } = openDatabase()
  try {
    const conn = await pool.getConnection()
    const other = await pool.getConnection()
    try {
      // All tables in this test are connection-local, never real publications.
      for (const table of [
        "game_builds",
        "sync_runs",
        "game_items",
        "game_item_locales",
        "game_releases",
        "game_item_classes",
        "game_item_subclasses",
        "game_item_qualities",
        "game_item_inventory_types",
        "game_item_bind_types",
        "game_item_details",
      ]) {
        await conn.query(`CREATE TEMPORARY TABLE tmp_${table} LIKE ${table}`)
        await conn.query(`ALTER TABLE tmp_${table} RENAME TO ${table}`)
      }
      const cases = [
        {
          product: "wowf",
          name: "无限测试物品",
          version: "1.0.0.1",
          price: "35",
          label: "Jewelry(OBSOLETE)",
        },
        {
          product: "wow_classic_titan",
          name: "时光测试物品",
          version: "3.80.2.71312",
          price: "36",
          label: "珠宝",
        },
        {
          product: "wow_anniversary",
          name: "周年测试物品",
          version: "2.5.6.71321",
          price: "36",
          label: "珠宝",
        },
      ] as const
      const runIds: number[] = []
      for (const entry of cases) {
        const { product, version, name, price, label } = entry
        const run = await locked(
          conn,
          async () => {
            await assert.rejects(
              locked(other, async () => {}, product),
              /Another sync/
            )
            const another =
              product === "wow_classic_titan"
                ? "wow_anniversary"
                : "wow_classic_titan"
            assert.equal(await locked(other, async () => true, another), true)
            const imported = await ingest(
              conn,
              version,
              source(
                "ID,ClassID,SubclassID,IconFileDataID\n25,2,7,135274\n",
                `ID,Display_lang,OverallQualityID,ItemLevel,InventoryType\n25,${name},1,2,21\n`
              ),
              1,
              product
            )
            await publish(conn, imported.runId, 0, product)
            return imported.runId
          },
          product
        )
        runIds.push(run)
        const dictionary = labelSource({
          ItemClass: classLabels.replace("宝石", label),
        })
        const labels = await syncLabels(
          conn,
          (table, build) => {
            assert.equal(build, version)
            return dictionary(table)
          },
          product
        )
        assert.equal(labels.runId, run)
        const details = await syncDetails(
          conn,
          (build) => {
            assert.equal(build, version)
            return detailBytes([
              {
                ...detail25,
                Display_lang: name,
                ItemLevel: "2",
                BuyPrice: price,
                MaxDurability: product === "wowf" ? "" : "20",
                ItemDelay: "1900",
              },
            ])
          },
          product
        )
        assert.equal(details.runId, run)
        assert.equal(details.matchedRows, 1)
      }
      assert.equal(new Set(runIds).size, 3)
      assert.equal(await current(conn), 0)
      for (const [i, entry] of cases.entries())
        assert.equal(await current(conn, entry.product), runIds[i])
      await locked(
        conn,
        async () => {
          await assert.rejects(
            publish(conn, runIds[1]!, runIds[2]!, "wow_anniversary"),
            /not ready/
          )
        },
        "wow_anniversary"
      )
      const [rows] = await conn.query<RowDataPacket[]>(
        "SELECT b.product,b.version,l.name,d.buy_price,d.max_durability,c.name AS class_name FROM game_releases p JOIN sync_runs r ON r.id=p.run_id JOIN game_builds b ON b.id=r.build_id JOIN game_item_locales l ON l.run_id=r.id AND l.item_id=25 AND l.locale=p.locale JOIN game_item_details d ON d.run_id=r.id AND d.item_id=25 AND d.locale=p.locale JOIN game_item_classes c ON c.run_id=r.id AND c.class_id=3 AND c.locale=p.locale ORDER BY r.id"
      )
      assert.deepEqual(
        rows.map((row) => [
          row.product,
          row.version,
          row.name,
          row.buy_price,
          row.max_durability,
          row.class_name,
        ]),
        cases.map(({ product, version, name, price, label }) => [
          product,
          version,
          name,
          Number(price),
          product === "wowf" ? null : 20,
          label,
        ])
      )
    } finally {
      conn.destroy()
      other.release()
    }
  } finally {
    await pool.end()
  }
})
