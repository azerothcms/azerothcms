import "./env.ts"
import { test } from "node:test"
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { migrate } from "drizzle-orm/mysql2/migrator"
import { openDatabase } from "../src/index.ts"
import { cleanupNonWowf } from "./cleanup.ts"

test("cleanup dry-run, strict scope, foreign-key rollback, wowf retention and idempotency", async () => {
  const original = new URL(process.env.DATABASE_URL ?? "")
  assert.ok(
    ["localhost", "127.0.0.1", "[::1]"].includes(original.hostname),
    "cleanup test requires a local database"
  )
  const name = "azcms_cleanup_" + randomBytes(6).toString("hex")
  const url = new URL(original)
  url.pathname = "/" + name
  assert.notEqual(url.pathname, original.pathname)
  const admin = openDatabase(original.toString())
  let created = false
  let fixture: ReturnType<typeof openDatabase> | undefined
  try {
    await admin.pool.query(
      "CREATE DATABASE ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci",
      [name]
    )
    created = true
    fixture = openDatabase(url.toString())
    await migrate(fixture.db, { migrationsFolder: "./migrations" })
    const conn = await fixture.pool.getConnection()
    try {
      await conn.query(
        "INSERT INTO game_builds VALUES(1,'wowf','1.60.1.1'),(2,'wow','1.60.1.1')"
      )
      await conn.query(
        "INSERT INTO sync_runs(id,build_id,product,locale,status) VALUES(1,1,'wowf','zhCN','ready'),(2,2,'wow','zhCN','ready')"
      )
      await conn.query(
        "INSERT INTO game_items(run_id,item_id) VALUES(1,25),(2,25)"
      )
      await conn.query(
        "INSERT INTO game_item_locales VALUES(1,'zhCN',25,'keep'),(2,'zhCN',25,'remove')"
      )
      await conn.query(
        "INSERT INTO game_item_classes VALUES(1,'zhCN',2,'keep'),(2,'zhCN',2,'remove')"
      )
      await conn.query(
        "INSERT INTO game_item_subclasses VALUES(1,'zhCN',2,7,'keep'),(2,'zhCN',2,7,'remove')"
      )
      await conn.query(
        "INSERT INTO game_item_qualities VALUES(1,'zhCN',1,'keep'),(2,'zhCN',1,'remove')"
      )
      await conn.query(
        "INSERT INTO game_item_inventory_types VALUES(1,'zhCN',21,'keep'),(2,'zhCN',21,'remove')"
      )
      await conn.query(
        "INSERT INTO game_item_bind_types VALUES(1,'zhCN',2,'keep'),(2,'zhCN',2,'remove')"
      )
      await conn.query(
        "INSERT INTO game_item_details(run_id,locale,item_id,bonding) VALUES(1,'zhCN',25,2),(2,'zhCN',25,2)"
      )
      await conn.query(
        "INSERT INTO game_releases VALUES('wowf','zhCN',1),('wow','zhCN',2)"
      )
      await conn.query(
        "INSERT INTO game_build_releases VALUES('wowf','zhCN',1,1),('wow','zhCN',2,2)"
      )
      const dry = await cleanupNonWowf(conn, name, false)
      assert.equal(dry.applied, false)
      assert.equal(Object.keys(dry.before.wow!).length, 12)
      await assert.rejects(
        cleanupNonWowf(conn, "azerothcms", true),
        /Wrong cleanup database/
      )
      await conn.query(
        "CREATE TABLE cleanup_test_guard(build_id int unsigned PRIMARY KEY,FOREIGN KEY(build_id) REFERENCES game_builds(id))"
      )
      await conn.query("INSERT INTO cleanup_test_guard VALUES(2)")
      await assert.rejects(cleanupNonWowf(conn, name, true))
      assert.deepEqual(
        (await cleanupNonWowf(conn, name, false)).before,
        dry.before
      )
      await conn.query("DROP TABLE cleanup_test_guard")
      const applied = await cleanupNonWowf(conn, name, true)
      assert.equal(applied.applied, true)
      assert.deepEqual(Object.keys(applied.after!), ["wowf"])
      assert.equal(
        Object.values(applied.deleted!).every((n) => n === 1),
        true
      )
      assert.equal(
        Object.values(applied.retained!).every((v) => v.rows === 1),
        true
      )
      const repeat = await cleanupNonWowf(conn, name, true)
      assert.deepEqual(repeat.retained, applied.retained)
      assert.equal(
        Object.values(repeat.deleted!).every((n) => n === 0),
        true
      )
    } finally {
      conn.release()
    }
  } finally {
    if (fixture) await fixture.pool.end()
    if (created) {
      assert.match(name, /^azcms_cleanup_[a-f0-9]{12}$/)
      await admin.pool.query("DROP DATABASE ??", [name])
    }
    await admin.pool.end()
  }
})
