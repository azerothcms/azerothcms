import assert from "node:assert/strict"
import { test } from "node:test"
import { parseBuild, resolveBuild, compareBuilds } from "./build-query.ts"
import { canonicalHref, productHref } from "./product-query.ts"
import { parseItemList, itemDetailHref, itemListHref } from "./item-query.ts"

test("Build parameters require single strict full or short value", () => {
  for (const n of [
    "",
    "0",
    "01",
    "1.2.3",
    "1.2.3.4.5",
    "1e3",
    " 71542",
    "71542/25",
    "__proto__",
    ["71542", "71542"],
  ]) {
    assert.equal(parseBuild(n).valid, false, String(n))
    const result = parseItemList({ build: n })
    assert.equal(result.valid, false)
    assert.equal(result.field, "build")
  }
  assert.deepEqual(parseBuild(undefined), { valid: true, build: undefined })
  assert.equal(
    parseItemList({ build: "1.60.1.71542", runId: "00042" }).runId,
    "42"
  )
  assert.equal(parseItemList({ build: "71542" }).build, "71542")
})
test("Only exact or uniquely matched published build resolves", () => {
  const old = { version: "1.60.1.71542", runId: 42 },
    newer = { version: "1.60.1.71619", runId: 43 },
    collision = { version: "2.1.0.71542", runId: 44 }
  assert.deepEqual(resolveBuild("71542", [old, newer]), {
    status: "ready",
    release: old,
  })
  assert.deepEqual(resolveBuild("1.60.1.71542", [old, newer, collision]), {
    status: "ready",
    release: old,
  })
  assert.equal(resolveBuild("71542", [old, collision]).status, "ambiguous")
  assert.equal(resolveBuild("0000", [old, newer]).status, "not-published")
  assert.equal(resolveBuild("71540", [old, newer]).status, "not-published")
  assert.equal(resolveBuild("71542", []).status, "not-published")
  assert.equal(resolveBuild("15.0.0.1", [old, newer]).status, "not-published")
  assert.ok(compareBuilds("1.10.0.2", "1.9.0.99") > 0)
  assert.ok(compareBuilds("1.10.0.2", "1.10.0.11") < 0)
})
test("Build stays in API query, never page link", () => {
  const input = {
    product: "wowf",
    build: "1.60.1.71542",
    query: "25",
    quality: 0,
    classId: 2,
    page: 3,
    pageSize: 5,
    runId: "42",
  }
  const detail = new URL(itemDetailHref(25, input), "https://example.invalid")
  const list = new URL(itemListHref(input), "https://example.invalid")
  assert.equal(detail.pathname, "/items/25")
  assert.equal(list.pathname, "/items")
  assert.equal(detail.searchParams.has("build"), false)
  assert.equal(list.searchParams.has("product"), false)
  assert.equal(productHref("/items", "wowf", "25"), "/items?q=25")
  assert.equal(
    canonicalHref("/items", { product: "wowf", q: "25", page: "3" }),
    "/items?q=25&page=3"
  )
})
