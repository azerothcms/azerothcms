import assert from "node:assert/strict"
import { test } from "node:test"
import { parseBuild, resolveBuild, compareBuilds } from "./build-query.ts"
import {
  buildFromPath,
  productHref,
  canonicalProductHref,
  buildDirectoryHref,
} from "./product-query.ts"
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
test("Fixed Build navigation pins path, while range changes discard stale parameters", () => {
  const build = "1.60.1.71542",
    product = "wowf"
  assert.equal(buildFromPath("/forever/" + build + "/items/25"), build)
  assert.equal(buildFromPath("/forever/71542/items"), undefined)
  assert.equal(buildFromPath("/forever/builds"), undefined)
  assert.equal(productHref("/", product, undefined, build), "/forever/" + build)
  assert.equal(
    productHref("/items", product, "25", build),
    "/forever/" + build + "/items?q=25"
  )
  const pinned = {
    product,
    build,
    query: "25",
    quality: 0,
    classId: 2,
    page: 3,
    pageSize: 5,
    runId: "42",
  }
  for (const link of [itemDetailHref(25, pinned), itemListHref(pinned)]) {
    const target = new URL(link, "https://example.invalid")
    assert.ok(target.pathname.startsWith("/forever/" + build + "/items"))
    assert.deepEqual(Object.fromEntries(target.searchParams), {
      q: "25",
      quality: "0",
      classId: "2",
      page: "3",
      pageSize: "5",
      runId: "42",
    })
  }
  assert.equal(
    canonicalProductHref(
      "/items",
      product,
      { product, build, q: "25", runId: "42" },
      build
    ),
    "/forever/" + build + "/items?q=25&runId=42"
  )
  assert.equal(
    buildDirectoryHref(product, "/items", "25", 2),
    "/forever/builds?target=items&q=25&page=2"
  )
  assert.equal(productHref("/items", "wowf", "25"), "/forever/items?q=25")
})
