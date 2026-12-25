import { cleanupNonWowf } from "../../packages/database/scripts/cleanup.ts"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { readFileSync } from "node:fs"
import { reviewed, upgrade } from "./upgrade.mjs"
import assert from "node:assert/strict"
import test from "node:test"
import { openDatabase } from "../../packages/database/src/index.ts"
import { current, locked } from "../../apps/sync/src/store.ts"
import { plan, promote, verifyCatalog, verifyCurrent } from "./promote.mjs"

const a = "wowf:1.60.1.71619:12"
test("reject invalid products, duplicates, latest and invalid IDs", () => {
  for (const args of [
    [a, a],
    ["wowf:latest:0"],
    ["wow:1.2.3.4:0"],
    ["x:1.2.3.4:0"],
    [a + ";"],
  ])
    assert.throws(() => plan(args))
})
test("fresh disposable MySQL only: stage, fail, retry, switch atomically", async (t) => {
  const url = new URL(process.env.DATABASE_URL)
  assert.equal(url.hostname, "127.0.0.1")
  assert.match(url.pathname, /^\/azerothcms_publish_test(?:_v10)?$/)
  const fromV10 = url.pathname.endsWith("_v10")
  const { pool } = openDatabase()
  const admin = await pool.getConnection(),
    other = await pool.getConnection()
  t.after(async () => {
    admin.destroy()
    other.destroy()
    await pool.end()
  })
  let conn = admin
  // Reconstruct the pre-0003 database on an empty, disposable CI schema.
  const [tables] = await conn.query("SHOW TABLES")
  assert.equal(tables.length, 0)
  await conn.query(
    "CREATE TABLE __drizzle_migrations(id SERIAL PRIMARY KEY,hash TEXT NOT NULL,created_at BIGINT)"
  )
  for (const step of reviewed().slice(0, fromV10 ? 4 : 3)) {
    for (const sql of step.statements) await conn.query(sql)
    await conn.query(
      "INSERT INTO __drizzle_migrations(hash,created_at) VALUES (?,?)",
      [step.hash, step.when]
    )
  }
  const manifest = plan(
    readFileSync(new URL("./products.txt", import.meta.url), "utf8")
      .trim()
      .split(/\r?\n/)
  )
  assert.equal(manifest.length, 1)
  const entries = plan([a])
  const legacy = [
    ...entries,
    { product: "wow", version: "12.1.7.71586", previous: 4 },
  ]
  for (const { product, version, previous } of legacy) {
    const [build] = await conn.query(
      "INSERT INTO game_builds(product,version) VALUES (?,?)",
      [product, version]
    )
    await conn.query(
      "INSERT INTO sync_runs(id,build_id,product,locale,status,finished_at,item_rows,sparse_rows,matched_rows) VALUES (?,?,?,'zhCN','ready',NOW(),1,1,1)",
      [previous, build.insertId, product]
    )
    await conn.query("INSERT INTO game_items VALUES (?,1,2,0,1,1,1,1)", [
      previous,
    ])
    await conn.query(
      "INSERT INTO game_item_locales VALUES (?,'zhCN',1,'Item')",
      [previous]
    )
    await conn.query(
      "INSERT INTO game_item_details(run_id,locale,item_id) VALUES (?,'zhCN',1)",
      [previous]
    )
    await conn.query("INSERT INTO game_releases VALUES (?,'zhCN',?)", [
      product,
      previous,
    ])
  }
  // An unapproved ready row must never be backfilled.
  await conn.query(
    "INSERT INTO sync_runs(build_id,product,locale,status,finished_at,item_rows,sparse_rows,matched_rows) SELECT build_id,product,locale,'ready',NOW(),1,1,1 FROM sync_runs WHERE id=12"
  )
  const [[hidden]] = await conn.query("SELECT MAX(id) id FROM sync_runs")
  await conn.query("UPDATE sync_runs SET status='failed' WHERE id=?", [
    hidden.id,
  ])
  await conn.query(
    "INSERT INTO game_builds(product,version) VALUES ('wowf','1.2.3.99999')"
  )
  await conn.query(
    "UPDATE sync_runs SET status='ready',build_id=LAST_INSERT_ID() WHERE id=?",
    [hidden.id]
  )
  await conn.query("UPDATE __drizzle_migrations SET hash='wrong' WHERE id=1")
  await assert.rejects(upgrade(conn), /history/)
  await conn.query("UPDATE __drizzle_migrations SET hash=? WHERE id=1", [
    reviewed()[0].hash,
  ])
  // Disposable server only. Reuse the reviewed grants while both new tables are absent.
  const prefix = fromV10 ? "ci10_" : "ci_"
  const accounts = ["azpublisher", "azupgrade", "azbackup", "azpurge"]
  const testPassword = "CiOnly_84!" + crypto.randomUUID()
  await conn.query(
    "CREATE USER " +
      accounts.map(() => "?@'127.0.0.1' IDENTIFIED BY ?").join(",") +
      " ACCOUNT LOCK",
    accounts.flatMap((u) => [prefix + u, testPassword])
  )
  const [locks] = await conn.query(
    "SELECT account_locked FROM mysql.user WHERE User IN (?)",
    [accounts.map((u) => prefix + u)]
  )
  assert.equal(locks.filter((r) => r.account_locked === "Y").length, 4)
  const grants = readFileSync(
    new URL("./publisher-grants.sql", import.meta.url),
    "utf8"
  )
    .replaceAll("azerothcms.", url.pathname.slice(1) + ".")
    .replaceAll("'az", "'" + prefix + "az")
  for (const sql of grants
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean))
    await conn.query(sql)
  const roles = []
  t.after(async () => {
    for (const r of roles) {
      r.conn.destroy()
      await r.pool.end()
    }
  })
  await conn.query(
    "ALTER USER " +
      accounts.map(() => "?@'127.0.0.1'").join(",") +
      " ACCOUNT UNLOCK",
    accounts.map((u) => prefix + u)
  )
  for (const user of accounts) {
    const target = new URL(url)
    target.username = prefix + user
    target.password = testPassword
    const { pool } = openDatabase(target.href)
    roles.push({ pool, conn: await pool.getConnection(), url: target.href })
  }
  const [worker, migrator, reader] = roles
  await assert.rejects(
    worker.conn.query("CREATE TABLE game_build_releases(id int)"),
    { code: "ER_TABLEACCESS_DENIED_ERROR" }
  )
  await assert.rejects(reader.conn.query("DELETE FROM game_releases WHERE 0"), {
    code: "ER_TABLEACCESS_DENIED_ERROR",
  })
  await assert.rejects(
    migrator.conn.query("UPDATE game_releases SET run_id=1 WHERE 0"),
    { code: "ER_TABLEACCESS_DENIED_ERROR" }
  )
  await upgrade(migrator.conn)
  await upgrade(migrator.conn)
  conn = worker.conn
  const directory = async () => {
    const [rows] = await other.query(
      "SELECT product,build_id,run_id FROM game_build_releases ORDER BY product,build_id"
    )
    return rows
  }
  const initial = await directory()
  assert.equal(initial.length, 1)
  assert.ok(!initial.some((r) => r.run_id === hidden.id))
  await assert.rejects(
    conn.query("UPDATE game_build_releases SET run_id=? WHERE product='wowf'", [
      hidden.id,
    ]),
    { code: "ER_NO_REFERENCED_ROW_2" }
  )
  const oldVersions = new Set(
    entries.filter((e) => e.previous).map((e) => e.version)
  )
  const ids = Array.from({ length: 5000 }, (_, i) => i + 1)
  const tags = [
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
  ].map((s) => "INVTYPE_" + s)
  tags.push(
    "ITEM_BIND_ON_PICKUP",
    "ITEM_BIND_ON_EQUIP",
    "ITEM_BIND_ON_USE",
    "ITEM_BIND_QUEST",
    ...ids.slice(0, 9).map((i) => "ITEM_QUALITY" + (i - 1) + "_DESC")
  )
  const csv = {
    Item:
      "ID,ClassID,SubclassID,IconFileDataID\n" +
      ids.map((i) => i + ",2,0,1").join("\n"),
    ItemSparse:
      "ID,Display_lang,OverallQualityID,ItemLevel,InventoryType,Bonding,DamageType,MinDamage_0,MinDamage_1,MinDamage_2,MinDamage_3,MinDamage_4,MaxDamage_0,MaxDamage_1,MaxDamage_2,MaxDamage_3,MaxDamage_4\n" +
      ids.map((i) => i + ",Item,1,1,1,2,1,10,0,0,0,0,20,0,0,0,0").join("\n"),
    ItemClass: "ID,ClassName_lang,ClassID\n1,Weapon,2\n",
    ItemSubClass:
      "DisplayName_lang,VerboseName_lang,ID,ClassID,SubClassID\nAxe,Axe,1,2,0\n",
    GlobalStrings:
      "ID,BaseTag,TagText_lang,Flags\n" +
      tags.map((s, i) => [i + 1, s, "Label", 1].join(",")).join("\n"),
  }
  let fail = true,
    calls = 0
  t.mock.method(globalThis, "fetch", async (input) => {
    calls++
    const u = new URL(input)
    assert.equal(u.origin, "https://wago.tools")
    if (u.pathname === "/api/builds")
      return Response.json(
        Object.fromEntries(
          entries.map((e) => [e.product, [{ ...e, is_bgdl: false }]])
        )
      )
    const table = u.pathname.split("/")[2]
    if (
      fail &&
      table === "GlobalStrings" &&
      u.searchParams.get("build") === entries.at(-1).version
    )
      throw Error("fixture failure")
    let data =
      table === "ItemSparse" && oldVersions.has(u.searchParams.get("build"))
        ? csv[table].split("\n").slice(0, 2).join("\n")
        : csv[table]
    if (
      table === "ItemSparse" &&
      entries.some(
        (e) =>
          ["wow", "wowf"].includes(e.product) &&
          e.version === u.searchParams.get("build")
      )
    )
      data = data
        .split("\n")
        .map((line) => line.split(",").slice(0, 7).join(","))
        .join("\n")
    return new Response(data, { headers: { "content-type": "text/csv" } })
  })
  await locked(
    other,
    () => assert.rejects(promote(conn, entries), /Another sync/),
    entries[0].product
  )
  await assert.rejects(promote(conn, entries), /fixture failure/)
  for (const { product, previous } of entries)
    assert.equal(await current(other, product), previous)
  fail = false
  await assert.rejects(
    promote(conn, entries, async () => {
      throw Error("activation refused")
    }),
    /activation refused/
  )
  for (const { product, previous } of entries)
    assert.equal(await current(other, product), previous)
  assert.deepEqual(await directory(), initial)
  await assert.rejects(
    promote(conn, entries, async () => {
      await other.query(
        "DELETE FROM game_item_qualities WHERE run_id=(SELECT MAX(id) FROM sync_runs WHERE product='wowf' AND status='ready')"
      )
    }),
    /Incomplete candidate/
  )
  assert.deepEqual(await directory(), initial)
  for (const e of entries)
    assert.equal(await current(other, e.product), e.previous)
  const changes = await promote(conn, entries)
  const after = await directory()
  assert.equal(after.length, 1)
  for (const c of changes)
    assert.ok(after.some((h) => h.run_id === c.run && h.build_id === c.build))
  assert.equal(changes.length, 1)
  const [[combat]] = await conn.query(
    "SELECT COUNT(*) AS n FROM game_releases p JOIN game_item_details d ON p.run_id=d.run_id AND d.item_id=1 WHERE d.bonding=2 AND d.damage_type=1 AND d.min_damage_0=10 AND d.max_damage_0=20"
  )
  assert.equal(combat.n, 0)
  assert.equal(
    (
      await other.query("SELECT run_id FROM game_releases WHERE product='wow'")
    )[0][0].run_id,
    4
  )
  await verifyCatalog(reader.conn, entries)
  const missing = changes.find((e) => e.product === "wowf").run
  await admin.query(
    "UPDATE game_item_details SET bonding=NULL WHERE run_id=?",
    [missing]
  )
  await assert.rejects(verifyCatalog(conn, entries), /Combat mismatch/)
  await admin.query("UPDATE game_item_details SET bonding=2 WHERE run_id=?", [
    missing,
  ])
  for (const { product, run } of changes)
    assert.equal(await current(other, product), run)
  const before = calls
  assert.deepEqual(await promote(conn, entries), [])
  assert.equal(calls, before)
  const args = [
    fileURLToPath(new URL("./promote.mjs", import.meta.url)),
    ...entries.map((e) => [e.product, e.version, e.previous].join(":")),
  ]
  for (const input of ["STOP\n", "COMMIT\n"]) {
    const cli = spawnSync(process.execPath, args, {
      env: { ...process.env, DATABASE_URL: worker.url },
      input,
      encoding: "utf8",
      timeout: 30000,
    })
    assert.equal(cli.stdout.trim(), "READY")
    assert.equal(cli.status, input.startsWith("COMMIT") ? 0 : 1)
  }
  await assert.rejects(
    promote(conn, plan(["wowf:1.2.3.4:0"])),
    /Unexpected current/
  )
  const check = spawnSync(process.execPath, [args[0], "verify-current"], {
    env: { ...process.env, DATABASE_URL: worker.url },
    encoding: "utf8",
    timeout: 30000,
  })
  assert.equal(check.status, 0)
  const mock =
    "globalThis.fetch=async u=>{const row={product:'wowf',version:'1.60.1.71619',is_bgdl:false};return Response.json(u.endsWith('/latest')?row:{wowf:[row]})}"
  const cli = spawnSync(
    process.execPath,
    [
      "--import=data:text/javascript," + encodeURIComponent(mock),
      fileURLToPath(new URL("../../apps/sync/src/cli.ts", import.meta.url)),
      "history",
      "import",
      "--follow-latest",
      "--product",
      "wowf",
      "--limit",
      "1",
      "--min-free-gib",
      "10",
    ],
    {
      env: { ...process.env, DATABASE_URL: worker.url },
      encoding: "utf8",
      timeout: 30000,
    }
  )
  assert.equal(cli.status, 0)
  assert.equal(JSON.parse(cli.stdout.trim()).status, "complete")
  assert.equal(await current(other, "wowf"), changes[0].run)
  const purge = roles[3].conn
  const schema = url.pathname.slice(1)
  await assert.rejects(
    purge.query("UPDATE game_releases SET run_id=1 WHERE 0"),
    { code: "ER_TABLEACCESS_DENIED_ERROR" }
  )
  await assert.rejects(worker.conn.query("DELETE FROM sync_runs WHERE 0"), {
    code: "ER_TABLEACCESS_DENIED_ERROR",
  })
  const preview = await cleanupNonWowf(purge, schema, false)
  assert.equal(preview.applied, false)
  await admin.query(
    "CREATE TABLE test_hold(id int unsigned PRIMARY KEY,FOREIGN KEY(id) REFERENCES game_builds(id))"
  )
  await admin.query(
    "INSERT INTO test_hold SELECT id FROM game_builds WHERE product='wow'"
  )
  await assert.rejects(cleanupNonWowf(purge, schema, true), {
    code: /^ER_ROW_IS_REFERENCED(?:_2)?$/,
  })
  assert.deepEqual(
    (await cleanupNonWowf(purge, schema, false)).before,
    preview.before
  )
  await admin.query("DROP TABLE test_hold")
  const cleaned = await cleanupNonWowf(purge, schema, true)
  assert.equal(cleaned.applied, true)
  assert.deepEqual(Object.keys(cleaned.after), ["wowf"])
  assert.deepEqual(await directory(), after)
  await verifyCatalog(reader.conn, entries)
  // Simulate a newer default chosen by the sync worker. Keep the old directory intact.
  const newer = "1.60.2.72000"
  const [build] = await admin.query(
    "INSERT INTO game_builds(product,version) VALUES ('wowf',?)",
    [newer]
  )
  const [batch] = await admin.query(
    "INSERT INTO sync_runs(build_id,product,locale,status,finished_at,item_rows,sparse_rows,matched_rows) SELECT ?,product,locale,status,NOW(),item_rows,sparse_rows,matched_rows FROM sync_runs WHERE id=?",
    [build.insertId, missing]
  )
  const id = batch.insertId
  for (const table of [
    "game_items",
    "game_item_locales",
    "game_item_details",
    "game_item_classes",
    "game_item_subclasses",
    "game_item_qualities",
    "game_item_inventory_types",
    "game_item_bind_types",
  ]) {
    const [columns] = await admin.query("SHOW COLUMNS FROM " + table)
    const names = columns
      .map((c) => c.Field)
      .filter((n) => n !== "run_id")
      .join(",")
    await admin.query(
      "INSERT INTO " +
        table +
        "(run_id," +
        names +
        ") SELECT ?," +
        names +
        " FROM " +
        table +
        " WHERE run_id=?",
      [id, missing]
    )
  }
  await admin.query(
    "INSERT INTO game_build_releases VALUES ('wowf','zhCN',?,?)",
    [build.insertId, id]
  )
  await admin.query("UPDATE game_releases SET run_id=? WHERE product='wowf'", [
    id,
  ])
  const snapshot = await directory()
  assert.equal(snapshot.length, 2)
  for (const mode of [
    "verify-current",
    "preserve-current",
    a,
    "preserve-current",
  ]) {
    const res = spawnSync(process.execPath, [args[0], mode], {
      env: { ...process.env, DATABASE_URL: reader.url },
      input: "COMMIT\n",
      encoding: "utf8",
      timeout: 30000,
    })
    assert.equal(res.status, 0)
    assert.equal(res.stdout.trim(), mode === "verify-current" ? "" : "READY")
    assert.equal(await current(other, "wowf"), id)
    assert.deepEqual(await directory(), snapshot)
  }
  await admin.query("DELETE FROM game_build_releases WHERE run_id=?", [id])
  await assert.rejects(verifyCurrent(reader.conn), /Catalog mismatch/)
  assert.equal(await current(other, "wowf"), id)
})
