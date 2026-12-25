import "./env.ts"
import { test } from "node:test"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { eq } from "drizzle-orm"
import { openDatabase } from "../src/index.ts"
import {
  findPublishedItem,
  findPublishedRelease,
  listPublishedReleases,
  searchReleaseItems,
} from "../src/items.ts"
import {
  DEFAULT_LOCALE,
  DEFAULT_PRODUCT,
  isProduct,
  PRODUCTS,
} from "../src/products.ts"
import { builds, itemLocales, items, releases, runs } from "../src/schema.ts"

test("reject invalid configuration before creating a pool", () => {
  assert.throws(() => openDatabase(""), /Missing DATABASE_URL/)
  assert.throws(() => openDatabase("mysql://user@localhost/"), /Expected mysql/)
})

test("published items respect batch, locale and product boundaries", async () => {
  const { db, pool } = openDatabase()
  const product = "test_" + randomUUID().slice(0, 16)
  const locale = "zhCN"
  const rollback = new Error("rollback test data")
  try {
    await assert.rejects(
      db.transaction(async (tx) => {
        const [build] = await tx
          .insert(builds)
          .values({ product, version: "12.1.7.71586" })
        const [batch] = await tx
          .insert(runs)
          .values({ product, locale, buildId: build.insertId })
        const runId = batch.insertId
        const item = { runId, itemId: 25, iconFileDataId: 135274, qualityId: 0 }
        const text = { runId, locale, itemId: 25, name: "破损的短剑" }
        await tx.insert(items).values(item)
        await tx.insert(itemLocales).values(text)
        const hasCode = (code: string) => (error: unknown) =>
          error instanceof Error &&
          (error.cause as NodeJS.ErrnoException)?.code === code
        await assert.rejects(
          tx.insert(items).values(item).execute(),
          hasCode("ER_DUP_ENTRY")
        )
        const wrongParent = hasCode("ER_NO_REFERENCED_ROW_2")
        await assert.rejects(
          tx
            .insert(itemLocales)
            .values({ ...text, locale: "enUS" })
            .execute(),
          wrongParent
        )
        await assert.rejects(
          tx
            .insert(releases)
            .values({ product: "other", locale, runId })
            .execute(),
          wrongParent
        )
        const read = () => findPublishedItem(tx, product, locale, 25)
        assert.equal(await read(), undefined)
        await tx.insert(releases).values({ product, locale, runId })
        assert.equal(await read(), undefined)
        await tx.update(runs).set({ status: "ready" }).where(eq(runs.id, runId))
        const result = await read()
        assert.equal(result?.name, text.name)
        assert.equal(result?.iconFileDataId, item.iconFileDataId)
        assert.equal(result?.qualityId, 0)
        assert.equal(
          await findPublishedItem(tx, product, "enUS", 25),
          undefined
        )
        assert.equal(
          (await findPublishedRelease(tx, product, locale))?.runId,
          runId
        )
        assert.equal(await findPublishedRelease(tx, product, "enUS"), undefined)
        assert.equal(
          (await searchReleaseItems(tx, runId, locale, "25"))[0]?.qualityId,
          0
        )
        assert.equal(
          (await searchReleaseItems(tx, runId, locale, "破损"))[0]?.id,
          25
        )
        await tx.insert(items).values([
          { runId, itemId: 26 },
          { runId, itemId: 27 },
          { runId, itemId: 28 },
        ])
        await tx.insert(itemLocales).values([
          { runId, locale, itemId: 27, name: "literal%_!" },
          { runId, locale, itemId: 28, name: "literalXY" },
        ])
        assert.equal(
          (await searchReleaseItems(tx, runId, locale, "26"))[0]?.name,
          null
        )
        assert.deepEqual(
          (await searchReleaseItems(tx, runId, locale, "literal%_")).map(
            (row) => row.id
          ),
          [27]
        )
        assert.deepEqual(
          await searchReleaseItems(tx, runId, locale, "4294967296"),
          []
        )
        throw rollback
      }),
      (err) => err === rollback
    )
    assert.deepEqual(
      await db.select().from(builds).where(eq(builds.product, product)),
      []
    )
  } finally {
    await pool.end()
  }
})

test("supported product IDs are exact, not object keys or coercions", () => {
  assert.deepEqual(Object.keys(PRODUCTS).sort(), [
    "wow",
    "wow_classic",
    "wow_classic_era",
    "wowf",
  ])
  assert.equal(DEFAULT_PRODUCT, "wow")
  assert.equal(DEFAULT_LOCALE, "zhCN")
  for (const product of Object.keys(PRODUCTS))
    assert.equal(isProduct(product), true)
  for (const invalid of [
    null,
    undefined,
    0,
    ["wow"],
    {},
    "",
    "WOW",
    "wowt",
    "constructor",
    "__proto__",
    "../wow",
  ]) {
    assert.equal(isProduct(invalid), false)
  }
})

test("release catalogue and same item IDs remain independently scoped by product", async () => {
  const { db, pool } = openDatabase()
  // Use real product keys under a unique artificial locale. No published
  // zhCN rows or other genuine release pointers are touched.
  const locale = "t" + randomUUID().slice(0, 7)
  const version = "0.0.0." + Date.now().toString()
  const rollback = new Error("rollback catalogue test data")
  try {
    await assert.rejects(
      db.transaction(async (tx) => {
        async function add(
          product: string,
          name: string,
          status: "ready" | "loading"
        ) {
          const [build] = await tx.insert(builds).values({ product, version })
          const [batch] = await tx
            .insert(runs)
            .values({
              product,
              locale,
              buildId: build.insertId,
              status,
              matchedRows: 1,
              itemRows: 1,
            })
          const runId = batch.insertId
          await tx.insert(items).values({ runId, itemId: 25, qualityId: 0 })
          await tx
            .insert(itemLocales)
            .values({ runId, itemId: 25, locale, name })
          await tx.insert(releases).values({ product, locale, runId })
          return runId
        }
        const retail = await add("wow", "Retail scoped item", "ready")
        const forever = await add("wowf", "Forever scoped item", "ready")
        const pending = await add("wow_classic", "Loading item", "loading")
        assert.notEqual(retail, forever)
        const active = await listPublishedReleases(tx, locale)
        assert.deepEqual(
          active
            .map((r) => [r.product, r.locale, r.version, r.runId])
            .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
          [
            ["wow", locale, version, retail],
            ["wowf", locale, version, forever],
          ]
        )
        assert.equal(
          active.some((r) => r.runId === pending),
          false
        )
        assert.equal(
          (await findPublishedRelease(tx, "wow", locale))?.runId,
          retail
        )
        assert.equal(
          (await findPublishedRelease(tx, "wowf", locale))?.runId,
          forever
        )
        assert.equal(
          await findPublishedRelease(tx, "wow_classic", locale),
          undefined
        )
        assert.equal(
          (await findPublishedItem(tx, "wow", locale, 25))?.name,
          "Retail scoped item"
        )
        assert.equal(
          (await findPublishedItem(tx, "wowf", locale, 25))?.name,
          "Forever scoped item"
        )
        assert.equal(
          await findPublishedItem(tx, "wow_classic", locale, 25),
          undefined
        )
        assert.equal(
          (await searchReleaseItems(tx, retail, locale, "25"))[0]?.name,
          "Retail scoped item"
        )
        assert.equal(
          (await searchReleaseItems(tx, forever, locale, "25"))[0]?.name,
          "Forever scoped item"
        )
        assert.deepEqual(
          await searchReleaseItems(tx, retail, locale, "Forever"),
          []
        )
        assert.deepEqual(
          await searchReleaseItems(tx, forever, locale, "Retail"),
          []
        )
        throw rollback
      }),
      (error) => error === rollback
    )
    assert.deepEqual(await listPublishedReleases(db, locale), [])
    assert.deepEqual(
      await db.select().from(builds).where(eq(builds.version, version)),
      []
    )
  } finally {
    await pool.end()
  }
})
