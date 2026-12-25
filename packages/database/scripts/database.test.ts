import "./env.ts"
import { test } from "node:test"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { and, eq } from "drizzle-orm"
import { openDatabase, type ItemDetails } from "../src/index.ts"
import {
  findPublishedBuild,
  findPublishedItem,
  findPublishedRelease,
  findReleaseItem,
  listPublishedBuilds,
  listPublishedReleases,
  listReleaseItemLabelOptions,
  searchReleaseItems,
} from "../src/items.ts"
import {
  DEFAULT_LOCALE,
  DEFAULT_PRODUCT,
  isProduct,
  PRODUCTS,
} from "../src/products.ts"
import {
  buildReleases,
  builds,
  itemBindTypes,
  itemClasses,
  itemDetails,
  itemInventoryTypes,
  itemLocales,
  itemQualities,
  items,
  itemSubclasses,
  releases,
  runs,
} from "../src/schema.ts"

type LegacyDetails = Omit<
  ItemDetails,
  "bonding" | "bindingName" | "damageType" | "damageRanges"
>

function legacyDetails(values: LegacyDetails): ItemDetails {
  return {
    ...values,
    bonding: null,
    bindingName: null,
    damageType: null,
    damageRanges: null,
  }
}

test("reject invalid configuration before creating a pool", () => {
  assert.throws(() => openDatabase(""), /Missing DATABASE_URL/)
  assert.throws(() => openDatabase("mysql://user@localhost/"), /Expected mysql/)
})

test("published items respect batch, locale and product boundaries", async () => {
  const { db, pool } = openDatabase()
  const product = "wowf"
  const locale = "t" + randomUUID().slice(0, 7)
  const version = "0.0.0." + Date.now()
  const rollback = new Error("rollback test data")
  try {
    await assert.rejects(
      db.transaction(async (tx) => {
        const [build] = await tx.insert(builds).values({ product, version })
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
            .values({ ...text, locale: "zzZZ" })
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
          await findPublishedItem(tx, product, "zzZZ", 25),
          undefined
        )
        assert.equal(
          (await findPublishedRelease(tx, product, locale))?.runId,
          runId
        )
        assert.equal(await findPublishedRelease(tx, product, "zzZZ"), undefined)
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
      await db.select().from(builds).where(eq(builds.version, version)),
      []
    )
  } finally {
    await pool.end()
  }
})

test("supported product IDs are exact, not object keys or coercions", () => {
  assert.deepEqual(Object.keys(PRODUCTS), ["wowf"])
  assert.equal(DEFAULT_PRODUCT, "wowf")
  assert.equal(DEFAULT_LOCALE, "zhCN")
  assert.equal(isProduct("wowf"), true)
  for (const invalid of [
    null,
    undefined,
    0,
    ["wowf"],
    {},
    "",
    "WOWF",
    "wow",
    "wow_classic",
    "wow_classic_era",
    "wow_classic_titan",
    "wow_anniversary",
    "wowt",
    "constructor",
    "__proto__",
    "../wowf",
  ])
    assert.equal(isProduct(invalid), false)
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
          const [batch] = await tx.insert(runs).values({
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
          [["wowf", locale, version, forever]]
        )
        assert.equal(
          active.some((r) => r.runId === pending),
          false
        )
        assert.equal(await findPublishedRelease(tx, "wow", locale), undefined)
        assert.equal(
          (await findPublishedRelease(tx, "wowf", locale))?.runId,
          forever
        )
        assert.equal(
          await findPublishedRelease(tx, "wow_classic", locale),
          undefined
        )
        assert.equal(await findPublishedItem(tx, "wow", locale, 25), undefined)
        assert.equal(
          (await findPublishedItem(tx, "wowf", locale, 25))?.name,
          "Forever scoped item"
        )
        assert.equal(
          await findPublishedItem(tx, "wow_classic", locale, 25),
          undefined
        )
        assert.equal(
          (await findReleaseItem(tx, retail, locale, 25))?.name,
          "Retail scoped item"
        )
        assert.equal(
          (await findReleaseItem(tx, forever, locale, 25))?.name,
          "Forever scoped item"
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

test("item pagination, combined filters and detail reads stay pinned to their immutable batch", async () => {
  const { db, pool } = openDatabase()
  const locale = "t" + randomUUID().slice(0, 7)
  const product = "wowf"
  const version = "0.0.0." + Date.now().toString()
  const rollback = new Error("rollback item detail test data")
  try {
    await assert.rejects(
      db.transaction(async (tx) => {
        const [build] = await tx.insert(builds).values({ product, version })
        const makeRun = async () =>
          (
            await tx.insert(runs).values({
              product,
              locale,
              buildId: build.insertId,
              status: "ready",
            })
          )[0].insertId
        const runId = await makeRun()
        const otherRun = await makeRun()
        await tx.insert(items).values([
          { runId, itemId: 40, qualityId: 0, classId: 0 },
          {
            runId,
            itemId: 10,
            qualityId: 0,
            classId: 2,
            subclassId: 0,
            baseItemLevel: 0,
            inventoryType: 0,
            iconFileDataId: 0,
          },
          { runId, itemId: 60 },
          { runId, itemId: 20, qualityId: 0, classId: 2 },
          { runId, itemId: 50, qualityId: 1, classId: 2 },
          { runId, itemId: 30, qualityId: 0, classId: 2 },
          { runId: otherRun, itemId: 10, qualityId: 4, classId: 7 },
        ])
        await tx.insert(itemLocales).values([
          { runId, itemId: 10, locale, name: "Sword literal%_!" },
          { runId, itemId: 20, locale, name: "Sword literalXY" },
          { runId, itemId: 30, locale, name: "Sword other" },
          { runId, itemId: 40, locale, name: "Sword other class" },
          { runId, itemId: 50, locale, name: "Sword other quality" },
          { runId: otherRun, itemId: 10, locale, name: "Other batch same ID" },
        ])
        await tx.insert(releases).values({ product, locale, runId })
        const list = (page: number) =>
          searchReleaseItems(tx, runId, locale, "", { page, pageSize: 2 })
        const ids = (rows: { id: number }[]) => rows.map((row) => row.id)
        const first = await list(1)
        const second = await list(2)
        const third = await list(3)
        assert.deepEqual(ids(first), [10, 20, 30])
        assert.deepEqual(ids(second), [30, 40, 50])
        assert.deepEqual(ids(third), [50, 60])
        assert.deepEqual(ids(await list(4)), [])
        assert.deepEqual(
          ids([...first.slice(0, 2), ...second.slice(0, 2), ...third]),
          [10, 20, 30, 40, 50, 60]
        )
        const filtered = { quality: 0, classId: 2, page: 1, pageSize: 2 }
        assert.deepEqual(
          ids(await searchReleaseItems(tx, runId, locale, "Sword", filtered)),
          [10, 20, 30]
        )
        assert.deepEqual(
          ids(
            await searchReleaseItems(tx, runId, locale, "Sword", {
              ...filtered,
              page: 2,
            })
          ),
          [30]
        )
        assert.deepEqual(
          ids(
            await searchReleaseItems(
              tx,
              runId,
              locale,
              "Sword literal%_",
              filtered
            )
          ),
          [10]
        )
        assert.deepEqual(
          ids(await searchReleaseItems(tx, runId, locale, "10", filtered)),
          [10]
        )
        assert.deepEqual(
          ids(
            await searchReleaseItems(tx, runId, locale, "10", {
              ...filtered,
              quality: 1,
            })
          ),
          []
        )
        assert.deepEqual(
          ids(
            await searchReleaseItems(tx, runId, locale, "10", {
              ...filtered,
              classId: 4,
            })
          ),
          []
        )
        assert.deepEqual(
          ids(await searchReleaseItems(tx, runId, locale, "", { quality: 0 })),
          [10, 20, 30, 40]
        )
        assert.deepEqual(
          ids(await searchReleaseItems(tx, runId, locale, "", { classId: 2 })),
          [10, 20, 30, 50]
        )
        assert.deepEqual(
          await searchReleaseItems(tx, runId, locale, "4294967296", filtered),
          []
        )
        assert.deepEqual(
          ids(await searchReleaseItems(tx, runId, locale, "", { classId: 0 })),
          [40]
        )
        for (const options of [
          { page: 0 },
          { page: 10001 },
          { pageSize: 0 },
          { pageSize: 101 },
        ]) {
          await assert.rejects(
            searchReleaseItems(tx, runId, locale, "", options),
            RangeError
          )
        }
        for (const id of [0, -1, 1.1, 4294967296])
          assert.equal(await findReleaseItem(tx, runId, locale, id), undefined)
        const detail = await findReleaseItem(tx, runId, locale, 10)
        assert.deepEqual(detail, {
          id: 10,
          name: "Sword literal%_!",
          qualityId: 0,
          classId: 2,
          subclassId: 0,
          baseItemLevel: 0,
          inventoryType: 0,
          inventoryTypeName: null,
          iconFileDataId: 0,
          className: null,
          subclassName: null,
          qualityName: null,
          details: null,
        })
        const baseOnly = await findReleaseItem(tx, runId, locale, 60)
        assert.deepEqual(baseOnly, {
          id: 60,
          name: null,
          qualityId: null,
          classId: null,
          subclassId: null,
          baseItemLevel: null,
          inventoryType: null,
          inventoryTypeName: null,
          iconFileDataId: null,
          className: null,
          subclassName: null,
          qualityName: null,
          details: null,
        })
        assert.equal(await findReleaseItem(tx, runId, locale, 999), undefined)
        assert.equal(
          (await findReleaseItem(tx, otherRun, locale, 10))?.name,
          "Other batch same ID"
        )
        assert.equal(await findReleaseItem(tx, otherRun, locale, 20), undefined)
        // Simulate publishing a new batch inside this isolated transaction;
        // previously pinned list/detail reads must never cross over to it.
        await tx
          .update(releases)
          .set({ runId: otherRun })
          .where(
            and(eq(releases.product, product), eq(releases.locale, locale))
          )
        assert.equal(
          (await findPublishedRelease(tx, product, locale))?.runId,
          otherRun
        )
        assert.equal(
          (await findPublishedItem(tx, product, locale, 10))?.name,
          "Other batch same ID"
        )
        assert.equal(
          (await findReleaseItem(tx, runId, locale, 10))?.name,
          "Sword literal%_!"
        )
        assert.deepEqual(ids(await list(2)), [30, 40, 50])
        throw rollback
      }),
      (error) => error === rollback
    )
    assert.deepEqual(
      await db.select().from(builds).where(eq(builds.version, version)),
      []
    )
  } finally {
    await pool.end()
  }
})

test("item dictionaries preserve zero, composite subclass keys, nullable fallbacks and published-run isolation", async () => {
  const { db, pool } = openDatabase()
  const locale = "t" + randomUUID().slice(0, 7)
  const version = "0.0.0." + Date.now().toString()
  const rollback = new Error("rollback dictionary test data")
  const hasCode = (code: string) => (error: unknown) =>
    error instanceof Error &&
    (error.cause as NodeJS.ErrnoException)?.code === code
  const duplicate = hasCode("ER_DUP_ENTRY")
  const wrongParent = hasCode("ER_NO_REFERENCED_ROW_2")
  try {
    await assert.rejects(
      db.transaction(async (tx) => {
        const addRun = async (product: string, buildVersion: string) => {
          const [build] = await tx
            .insert(builds)
            .values({ product, version: buildVersion })
          return (
            await tx.insert(runs).values({
              product,
              locale,
              buildId: build.insertId,
              status: "ready",
            })
          )[0].insertId
        }
        const runId = await addRun("wowf", version)
        const nextRun = await addRun("wowf", version + "1")
        const forever = await addRun("wow", version)
        await tx.insert(items).values([
          { runId, itemId: 10, classId: 0, subclassId: 0, qualityId: 0 },
          { runId, itemId: 20, classId: 2, subclassId: 0, qualityId: 1 },
          { runId, itemId: 30, classId: 4, subclassId: 0, qualityId: 1 },
          { runId, itemId: 40, classId: 9, subclassId: 7, qualityId: 8 },
          { runId, itemId: 50, classId: 2, subclassId: 1, qualityId: 0 },
          { runId, itemId: 60 },
          {
            runId: nextRun,
            itemId: 10,
            classId: 0,
            subclassId: 0,
            qualityId: 0,
          },
          {
            runId: forever,
            itemId: 10,
            classId: 0,
            subclassId: 0,
            qualityId: 0,
          },
        ])
        await tx.insert(itemLocales).values([
          { runId, itemId: 10, locale, name: "Zero item" },
          { runId, itemId: 20, locale, name: "Weapon item" },
          { runId, itemId: 30, locale, name: "Armor item" },
          { runId, itemId: 40, locale, name: "No dictionary item" },
          { runId: nextRun, itemId: 10, locale, name: "Next build item" },
          { runId: forever, itemId: 10, locale, name: "Forever item" },
        ])
        await tx.insert(releases).values([
          { product: "wowf", locale, runId },
          { product: "wow", locale, runId: forever },
        ])
        const classZero = { runId, locale, classId: 0, name: "Zero class" }
        const subclassZero = {
          runId,
          locale,
          classId: 0,
          subclassId: 0,
          name: "Zero subclass",
        }
        const qualityZero = { runId, locale, qualityId: 0, name: "Poor" }
        await tx
          .insert(itemClasses)
          .values([
            { runId, locale, classId: 4, name: "Armor" },
            classZero,
            { runId, locale, classId: 2, name: "Weapon" },
          ])
        await tx
          .insert(itemSubclasses)
          .values([
            { runId, locale, classId: 2, subclassId: 0, name: "One-hand axe" },
            subclassZero,
            { runId, locale, classId: 4, subclassId: 0, name: "Misc armor" },
          ])
        await tx
          .insert(itemQualities)
          .values([
            { runId, locale, qualityId: 1, name: "Common" },
            qualityZero,
          ])
        await assert.rejects(
          tx.insert(itemClasses).values(classZero).execute(),
          duplicate
        )
        await assert.rejects(
          tx.insert(itemSubclasses).values(subclassZero).execute(),
          duplicate
        )
        await assert.rejects(
          tx.insert(itemQualities).values(qualityZero).execute(),
          duplicate
        )
        await assert.rejects(
          tx
            .insert(itemClasses)
            .values({ ...classZero, locale: "enUS" })
            .execute(),
          wrongParent
        )
        await assert.rejects(
          tx
            .insert(itemSubclasses)
            .values({ ...subclassZero, locale: "enUS" })
            .execute(),
          wrongParent
        )
        await assert.rejects(
          tx
            .insert(itemQualities)
            .values({ ...qualityZero, locale: "enUS" })
            .execute(),
          wrongParent
        )
        const labels = (
          item:
            | {
                className: string | null
                subclassName: string | null
                qualityName: string | null
              }
            | undefined
        ) => item && [item.className, item.subclassName, item.qualityName]
        const options = () => listReleaseItemLabelOptions(tx, runId, locale)
        const expectedOptions = {
          classes: [
            { id: 0, name: "Zero class" },
            { id: 2, name: "Weapon" },
            { id: 4, name: "Armor" },
          ],
          qualities: [
            { id: 0, name: "Poor" },
            { id: 1, name: "Common" },
          ],
        }
        assert.deepEqual(await options(), expectedOptions)
        assert.deepEqual(
          await listReleaseItemLabelOptions(tx, nextRun, locale),
          { classes: [], qualities: [] }
        )
        assert.deepEqual(await listReleaseItemLabelOptions(tx, runId, "enUS"), {
          classes: [],
          qualities: [],
        })
        assert.deepEqual(
          labels(await findReleaseItem(tx, nextRun, locale, 10)),
          [null, null, null]
        )
        assert.deepEqual(labels(await findReleaseItem(tx, runId, "enUS", 10)), [
          null,
          null,
          null,
        ])
        for (const [id, expected] of [
          [10, ["Zero class", "Zero subclass", "Poor"]],
          [20, ["Weapon", "One-hand axe", "Common"]],
          [30, ["Armor", "Misc armor", "Common"]],
          [40, [null, null, null]],
          [50, ["Weapon", null, "Poor"]],
          [60, [null, null, null]],
        ] as const) {
          assert.deepEqual(
            labels(await findReleaseItem(tx, runId, locale, id)),
            expected
          )
          assert.deepEqual(
            labels(
              (await searchReleaseItems(tx, runId, locale, String(id)))[0]
            ),
            expected
          )
        }
        const zero = await findReleaseItem(tx, runId, locale, 10)
        assert.deepEqual(
          [zero?.classId, zero?.subclassId, zero?.qualityId],
          [0, 0, 0]
        )
        const missing = await findReleaseItem(tx, runId, locale, 40)
        assert.deepEqual(
          [missing?.classId, missing?.subclassId, missing?.qualityId],
          [9, 7, 8]
        )
        assert.equal((await findReleaseItem(tx, runId, locale, 50))?.name, null)
        assert.deepEqual(
          (
            await searchReleaseItems(tx, runId, locale, "", {
              page: 1,
              pageSize: 2,
            })
          ).map((row) => row.id),
          [10, 20, 30]
        )
        assert.deepEqual(
          (
            await searchReleaseItems(tx, runId, locale, "", {
              page: 2,
              pageSize: 2,
            })
          ).map((row) => row.id),
          [30, 40, 50]
        )
        assert.deepEqual(
          (
            await searchReleaseItems(tx, runId, locale, "", {
              quality: 0,
              classId: 0,
            })
          ).map((row) => row.id),
          [10]
        )
        assert.deepEqual(
          labels(await findPublishedItem(tx, "wowf", locale, 10)),
          ["Zero class", "Zero subclass", "Poor"]
        )
        for (const [target, prefix] of [
          [nextRun, "Next"],
          [forever, "Forever"],
        ] as const) {
          await tx
            .insert(itemClasses)
            .values({ ...classZero, runId: target, name: prefix + " class" })
          await tx.insert(itemSubclasses).values({
            ...subclassZero,
            runId: target,
            name: prefix + " subclass",
          })
          await tx.insert(itemQualities).values({
            ...qualityZero,
            runId: target,
            name: prefix + " quality",
          })
          assert.deepEqual(
            labels(await findReleaseItem(tx, target, locale, 10)),
            [prefix + " class", prefix + " subclass", prefix + " quality"]
          )
        }
        assert.deepEqual(
          labels(await findPublishedItem(tx, "wow", locale, 10)),
          undefined
        )
        // A failed replacement after deleting the previous labels must restore
        // all three tables together, leaving item data and release pointer intact.
        await assert.rejects(
          tx.transaction(async (replacement) => {
            await replacement
              .delete(itemClasses)
              .where(
                and(
                  eq(itemClasses.runId, runId),
                  eq(itemClasses.locale, locale)
                )
              )
            await replacement
              .delete(itemSubclasses)
              .where(
                and(
                  eq(itemSubclasses.runId, runId),
                  eq(itemSubclasses.locale, locale)
                )
              )
            await replacement
              .delete(itemQualities)
              .where(
                and(
                  eq(itemQualities.runId, runId),
                  eq(itemQualities.locale, locale)
                )
              )
            await replacement
              .insert(itemClasses)
              .values({ ...classZero, name: "Changed class" })
            await replacement
              .insert(itemSubclasses)
              .values({ ...subclassZero, name: "Changed subclass" })
            await replacement
              .insert(itemQualities)
              .values([qualityZero, qualityZero])
          }),
          duplicate
        )
        assert.deepEqual(await options(), expectedOptions)
        assert.deepEqual(labels(await findReleaseItem(tx, runId, locale, 10)), [
          "Zero class",
          "Zero subclass",
          "Poor",
        ])
        assert.equal(
          (await findPublishedRelease(tx, "wowf", locale))?.runId,
          runId
        )
        await tx
          .update(releases)
          .set({ runId: nextRun })
          .where(and(eq(releases.product, "wowf"), eq(releases.locale, locale)))
        assert.deepEqual(
          labels(await findPublishedItem(tx, "wowf", locale, 10)),
          ["Next class", "Next subclass", "Next quality"]
        )
        assert.deepEqual(
          labels(await findPublishedItem(tx, "wow", locale, 10)),
          undefined
        )
        assert.deepEqual(labels(await findReleaseItem(tx, runId, locale, 10)), [
          "Zero class",
          "Zero subclass",
          "Poor",
        ])
        assert.deepEqual(await options(), expectedOptions)
        throw rollback
      }),
      (err) => err === rollback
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

test("optional item details preserve signed and unsigned values, source blanks and pinned release scope", async () => {
  const { db, pool } = openDatabase()
  const locale = "t" + randomUUID().slice(0, 7)
  const otherLocale = "u" + randomUUID().slice(0, 7)
  const version = "0.0.0." + Date.now().toString()
  const rollback = new Error("rollback optional item details")
  const hasCode = (code: string) => (error: unknown) =>
    error instanceof Error &&
    (error.cause as NodeJS.ErrnoException)?.code === code
  const none: LegacyDetails = {
    requiredLevel: null,
    stackable: null,
    maxCount: null,
    buyPrice: null,
    sellPrice: null,
    vendorStackCount: null,
    maxDurability: null,
    itemDelay: null,
    description: null,
  }
  const source: LegacyDetails = {
    requiredLevel: -128,
    stackable: -2147483648,
    maxCount: -1,
    buyPrice: 4294967295,
    sellPrice: 0,
    vendorStackCount: 1,
    maxDurability: null,
    itemDelay: 65535,
    description: 'Line 1\n"Quoted" <script>alert(1)</script>',
  }
  const zero: LegacyDetails = {
    requiredLevel: 0,
    stackable: 0,
    maxCount: 0,
    buyPrice: 0,
    sellPrice: 0,
    vendorStackCount: 0,
    maxDurability: 0,
    itemDelay: 0,
    description: "",
  }
  try {
    await assert.rejects(
      db.transaction(async (tx) => {
        async function addRun(
          product: string,
          selectedLocale: string,
          version: string
        ) {
          const [build] = await tx.insert(builds).values({ product, version })
          // A distinct build is used for each run below except Wago products
          // deliberately sharing a version string; the product remains scoped.
          return (
            await tx.insert(runs).values({
              product,
              locale: selectedLocale,
              buildId: build.insertId,
              status: "ready",
            })
          )[0].insertId
        }
        const runId = await addRun("wowf", locale, version)
        const nextRun = await addRun("wowf", locale, version + "1")
        const forever = await addRun("wow", locale, version)
        const localized = await addRun("wowf", otherLocale, version + "2")
        await tx.insert(items).values([
          { runId, itemId: 10, classId: 2, qualityId: 0 },
          { runId, itemId: 20 },
          { runId, itemId: 30 },
          { runId, itemId: 40 },
          { runId, itemId: 50 },
          { runId: nextRun, itemId: 10, classId: 2, qualityId: 0 },
          { runId: forever, itemId: 10, classId: 2, qualityId: 0 },
          { runId: localized, itemId: 10, classId: 2, qualityId: 0 },
        ])
        await tx.insert(itemLocales).values([
          { runId, itemId: 10, locale, name: "Prior item" },
          { runId, itemId: 20, locale, name: "Unknown fields item" },
          { runId, itemId: 30, locale, name: "Unbackfilled item" },
          { runId, itemId: 40, locale, name: "Zero detail item" },
          { runId: nextRun, itemId: 10, locale, name: "Next item" },
          { runId: forever, itemId: 10, locale, name: "Forever item" },
          {
            runId: localized,
            itemId: 10,
            locale: otherLocale,
            name: "Other locale item",
          },
        ])
        await tx.insert(releases).values([
          { product: "wowf", locale, runId },
          { product: "wow", locale, runId: forever },
          { product: "wowf", locale: otherLocale, runId: localized },
        ])
        const next = {
          ...source,
          buyPrice: 18,
          maxDurability: 20,
          description: "Next build",
        }
        const foreverValues = {
          ...source,
          buyPrice: 35,
          sellPrice: 7,
          itemDelay: 1900,
          description: "Forever build",
        }
        const localizedValues = {
          ...source,
          description: "Other locale description",
        }
        await tx.insert(itemDetails).values([
          { runId, locale, itemId: 10, ...source },
          { runId, locale, itemId: 20 },
          { runId, locale, itemId: 40, ...zero },
          { runId, locale, itemId: 50, ...source },
          { runId: nextRun, locale, itemId: 10, ...next },
          { runId: forever, locale, itemId: 10, ...foreverValues },
          {
            runId: localized,
            locale: otherLocale,
            itemId: 10,
            ...localizedValues,
          },
        ])
        await assert.rejects(
          tx
            .insert(itemDetails)
            .values({ runId, locale, itemId: 10 })
            .execute(),
          hasCode("ER_DUP_ENTRY")
        )
        await assert.rejects(
          tx
            .insert(itemDetails)
            .values({ runId, locale: otherLocale, itemId: 10 })
            .execute(),
          hasCode("ER_NO_REFERENCED_ROW_2")
        )
        await assert.rejects(
          tx
            .insert(itemDetails)
            .values({ runId, locale, itemId: 999 })
            .execute(),
          hasCode("ER_NO_REFERENCED_ROW_2")
        )
        const detail = await findReleaseItem(tx, runId, locale, 10)
        assert.equal(detail?.id, 10)
        assert.equal(detail?.name, "Prior item")
        assert.equal(detail?.qualityId, 0)
        assert.deepEqual(detail?.details, legacyDetails(source))
        assert.deepEqual(
          (await findPublishedItem(tx, "wowf", locale, 10))?.details,
          legacyDetails(source)
        )
        assert.deepEqual(
          (await findReleaseItem(tx, runId, locale, 20))?.details,
          legacyDetails(none)
        )
        assert.equal(
          (await findReleaseItem(tx, runId, locale, 30))?.details,
          null
        )
        assert.deepEqual(
          (await findReleaseItem(tx, runId, locale, 40))?.details,
          legacyDetails(zero)
        )
        const baseOnly = await findReleaseItem(tx, runId, locale, 50)
        assert.equal(baseOnly?.name, null)
        assert.deepEqual(baseOnly?.details, legacyDetails(source))
        assert.equal(
          (await findReleaseItem(tx, runId, otherLocale, 10))?.details,
          null
        )
        assert.equal(await findReleaseItem(tx, runId, locale, 999), undefined)
        assert.deepEqual(
          (await findReleaseItem(tx, nextRun, locale, 10))?.details,
          legacyDetails(next)
        )
        assert.deepEqual(
          (await findPublishedItem(tx, "wow", locale, 10))?.details,
          undefined
        )
        assert.deepEqual(
          (await findPublishedItem(tx, "wowf", otherLocale, 10))?.details,
          legacyDetails(localizedValues)
        )
        const list = await searchReleaseItems(tx, runId, locale, "10")
        assert.equal(list.length, 1)
        assert.equal(list[0]?.id, 10)
        assert.equal(Object.hasOwn(list[0]!, "details"), false)
        assert.equal(Object.hasOwn(list[0]!, "buyPrice"), false)
        // SQL error during replacement must leave the old optional details and
        // their parent item/release visible with the same original values.
        await assert.rejects(
          tx.transaction(async (replacement) => {
            await replacement
              .delete(itemDetails)
              .where(
                and(
                  eq(itemDetails.runId, runId),
                  eq(itemDetails.locale, locale)
                )
              )
            await replacement
              .insert(itemDetails)
              .values({ runId, locale, itemId: 999, ...zero })
          }),
          hasCode("ER_NO_REFERENCED_ROW_2")
        )
        assert.deepEqual(
          (await findReleaseItem(tx, runId, locale, 10))?.details,
          legacyDetails(source)
        )
        assert.deepEqual(
          (await findReleaseItem(tx, runId, locale, 40))?.details,
          legacyDetails(zero)
        )
        assert.equal(
          (await findPublishedRelease(tx, "wowf", locale))?.runId,
          runId
        )
        await tx
          .update(releases)
          .set({ runId: nextRun })
          .where(and(eq(releases.product, "wowf"), eq(releases.locale, locale)))
        assert.deepEqual(
          (await findPublishedItem(tx, "wowf", locale, 10))?.details,
          legacyDetails(next)
        )
        assert.deepEqual(
          (await findReleaseItem(tx, runId, locale, 10))?.details,
          legacyDetails(source)
        )
        assert.deepEqual(
          (await findPublishedItem(tx, "wow", locale, 10))?.details,
          undefined
        )
        assert.deepEqual(
          (await findPublishedItem(tx, "wowf", otherLocale, 10))?.details,
          legacyDetails(localizedValues)
        )
        throw rollback
      }),
      (err) => err === rollback
    )
    assert.deepEqual(await listPublishedReleases(db, locale), [])
    assert.deepEqual(await listPublishedReleases(db, otherLocale), [])
    assert.deepEqual(
      await db.select().from(builds).where(eq(builds.version, version)),
      []
    )
  } finally {
    await pool.end()
  }
})

test("historical catalogue exposes only exact published ready builds and preserves default pointer", async () => {
  const { db, pool } = openDatabase()
  const locale = "t" + randomUUID().slice(0, 7)
  const otherLocale = "u" + randomUUID().slice(0, 7)
  const rollback = new Error("rollback historical catalogue")
  const version = "0.0.0." + Date.now()
  const badParent = (error: unknown) =>
    error instanceof Error &&
    (error.cause as NodeJS.ErrnoException)?.code === "ER_NO_REFERENCED_ROW_2"
  try {
    await assert.rejects(
      db.transaction(async (tx) => {
        async function seed(
          product: string,
          version: string,
          status: "ready" | "loading" | "failed" = "ready",
          selectedLocale = locale
        ) {
          const [b] = await tx.insert(builds).values({ product, version })
          const [r] = await tx.insert(runs).values({
            product,
            locale: selectedLocale,
            buildId: b.insertId,
            status,
            itemRows: 1,
            sparseRows: 1,
            matchedRows: 1,
          })
          await tx.insert(items).values({ runId: r.insertId, itemId: 25 })
          await tx.insert(itemLocales).values({
            runId: r.insertId,
            itemId: 25,
            locale: selectedLocale,
            name: product + ":" + version,
          })
          return {
            product,
            locale: selectedLocale,
            buildId: b.insertId,
            runId: r.insertId,
          }
        }
        const current = await seed("wowf", version)
        const history = await seed("wowf", version + "1")
        const other = await seed("wow", version + "1")
        const hidden = await seed("wowf", version + "2")
        const failed = await seed("wowf", version + "3", "failed")
        const loading = await seed("wowf", version + "4", "loading")
        const localized = await seed(
          "wowf",
          version + "5",
          "ready",
          otherLocale
        )
        await tx
          .insert(releases)
          .values({ product: "wowf", locale, runId: current.runId })
        await tx
          .insert(buildReleases)
          .values([current, history, other, failed, loading, localized])
        let rows = await listPublishedBuilds(tx, "wowf", locale)
        assert.deepEqual(
          new Set(rows.map((row) => row.runId)),
          new Set([current.runId, history.runId])
        )
        assert.equal(
          (await findPublishedBuild(tx, "wowf", locale, version + "1"))?.runId,
          history.runId
        )
        assert.equal(
          (await findPublishedBuild(tx, "wow", locale, version + "1"))?.runId,
          undefined
        )
        assert.equal(
          (await findPublishedBuild(tx, "wowf", otherLocale, version + "5"))
            ?.runId,
          localized.runId
        )
        for (const v of [
          version + "2",
          version + "3",
          version + "4",
          version + "5",
          version + "1 ",
        ])
          assert.equal(
            await findPublishedBuild(tx, "wowf", locale, v),
            undefined
          )
        assert.equal(
          (await findPublishedRelease(tx, "wowf", locale))?.runId,
          current.runId
        )
        assert.equal(
          (await findReleaseItem(tx, history.runId, locale, 25))?.name,
          "wowf:" + version + "1"
        )
        for (const mismatch of [
          { ...history, buildId: hidden.buildId },
          { ...history, product: "wow", buildId: hidden.buildId },
          { ...history, locale: otherLocale, buildId: hidden.buildId },
        ])
          await assert.rejects(
            tx.insert(buildReleases).values(mismatch).execute(),
            badParent
          )
        // Replacement of only a particular build leaves the default build and other products unchanged.
        const [replacement] = await tx.insert(runs).values({
          product: "wowf",
          locale,
          buildId: history.buildId,
          status: "ready",
        })
        await tx
          .update(buildReleases)
          .set({ runId: replacement.insertId })
          .where(
            and(
              eq(buildReleases.product, "wowf"),
              eq(buildReleases.locale, locale),
              eq(buildReleases.buildId, history.buildId)
            )
          )
        assert.equal(
          (await findPublishedBuild(tx, "wowf", locale, version + "1"))?.runId,
          replacement.insertId
        )
        assert.equal(
          (await findPublishedRelease(tx, "wowf", locale))?.runId,
          current.runId
        )
        assert.equal(
          (await findPublishedBuild(tx, "wow", locale, version + "1"))?.runId,
          undefined
        )
        throw rollback
      }),
      (error) => error === rollback
    )
    assert.deepEqual(await listPublishedBuilds(db, "wowf", locale), [])
  } finally {
    await pool.end()
  }
})
