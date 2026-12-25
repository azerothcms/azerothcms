import assert from "node:assert/strict"
import { test } from "node:test"
import { PRODUCTS } from "@workspace/database/products"
import { parseSearchQuery } from "./search-query.ts"
import {
  canonicalProductHref,
  parseCanonicalProductQuery,
  productFromPath,
  productFromSlug,
  productHref,
  productPath,
  productSlug,
} from "./product-query.ts"
import {
  itemDetailHref,
  itemListHref,
  parseItemId,
  parseItemList,
} from "./item-query.ts"

const slugs = {
  wow: "retail",
  wow_classic: "classic",
  wow_classic_era: "era",
  wowf: "forever",
  wow_classic_titan: "titan",
  wow_anniversary: "anniversary",
}

test("trims text and rejects malformed or out-of-range searches", () => {
  assert.deepEqual(parseSearchQuery(" 25 "), { valid: true, query: "25" })
  assert.deepEqual(parseSearchQuery(" 破损 "), { valid: true, query: "破损" })
  assert.equal(parseSearchQuery(["25", "26"]).valid, false)
  assert.equal(parseSearchQuery("0").valid, false)
  assert.equal(parseSearchQuery("4294967296").valid, false)
  assert.equal(parseSearchQuery("a".repeat(81)).valid, false)
})

test("item list defaults, normalized IDs and bounded numeric fields", () => {
  assert.deepEqual(parseItemList({}), {
    valid: true,
    product: "wow",
    query: "",
    page: 1,
    pageSize: 20,
    quality: undefined,
    classId: undefined,
    runId: undefined,
  })
  assert.deepEqual(
    parseItemList({ q: "  ", utm_source: "tracking" }),
    parseItemList({})
  )
  assert.deepEqual(
    parseItemList({
      product: "wowf",
      locale: "zhCN",
      q: " 00025 ",
      page: "010000",
      pageSize: "0100",
      quality: "000",
      classId: "4294967295",
      runId: "00042",
    }),
    {
      valid: true,
      product: "wowf",
      query: "25",
      page: 10000,
      pageSize: 100,
      quality: 0,
      classId: 4294967295,
      runId: "42",
    }
  )
  assert.equal(
    parseItemList({
      q: "4294967295",
      quality: "4294967295",
      classId: "0",
      runId: "4294967295",
    }).valid,
    true
  )
  assert.equal(parseItemList({ q: "x".repeat(80) }).valid, true)
  assert.equal(parseItemList({ q: "😀".repeat(80) }).valid, true)
  for (const product of Object.keys(PRODUCTS)) {
    assert.equal(parseItemList({ product }).product, product)
  }
})

test("invalid, duplicate and out-of-range item parameters identify their field", () => {
  for (const [field, invalid] of Object.entries({
    product: ["", "WOW", "wowt", "__proto__", ["wow", "wow"]],
    locale: ["", "enUS", ["zhCN", "zhCN"]],
    q: ["0", "4294967296", "a".repeat(81), ["25", "25"]],
    page: [
      "",
      "0",
      "-1",
      "+1",
      "1.0",
      "1e2",
      "0x10",
      " 1 ",
      "10001",
      ["1", "1"],
    ],
    pageSize: ["", "0", "101", "1e2", ["20", "20"]],
    quality: ["", "-1", "4294967296", "1.1", ["0", "0"]],
    classId: ["", "-1", "4294967296", "1e2", ["2", "2"]],
    runId: ["", "0", "-1", "4294967296", "1e3", ["42", "42"]],
  })) {
    for (const value of invalid) {
      const result = parseItemList({ [field]: value })
      assert.equal(result.valid, false, field + ":" + JSON.stringify(value))
      assert.equal(result.field, field)
      assert.ok(result.reason)
    }
  }
})

test("detail IDs accept only positive decimal uint32 strings", () => {
  assert.equal(parseItemId("00025"), 25)
  assert.equal(parseItemId("1"), 1)
  assert.equal(parseItemId("4294967295"), 4294967295)
  for (const invalid of [
    undefined,
    null,
    25,
    [],
    ["25"],
    "",
    "0",
    "-1",
    "+1",
    "1.0",
    "1e2",
    "0x10",
    " 25 ",
    "4294967296",
    "../25",
  ]) {
    assert.equal(parseItemId(invalid), undefined, String(invalid))
  }
})

test("canonical hrefs preserve effective filters and batch without redundant defaults", () => {
  assert.equal(
    itemListHref({ product: "wow", query: "", page: 1, pageSize: 20 }),
    "/retail/items"
  )
  assert.equal(
    itemDetailHref(25, { product: "wow", page: 1, pageSize: 20 }),
    "/retail/items/25"
  )
  const input = {
    product: "wow_classic_era",
    query: "literal%_! & +",
    quality: 0,
    classId: 2,
    page: 3,
    pageSize: 5,
    runId: "42",
  }
  const list = new URL(itemListHref(input), "https://example.invalid")
  const detail = new URL(itemDetailHref(25, input), "https://example.invalid")
  assert.equal(list.pathname, "/era/items")
  assert.equal(detail.pathname, "/era/items/25")
  assert.equal(list.searchParams.has("product"), false)
  assert.equal(detail.searchParams.has("product"), false)
  assert.equal(detail.search, list.search)
  assert.deepEqual(
    parseItemList({
      ...Object.fromEntries(list.searchParams),
      product: productFromPath(list.pathname),
    }),
    {
      valid: true,
      ...input,
    }
  )
  assert.deepEqual(
    parseItemList({
      ...Object.fromEntries(detail.searchParams),
      product: productFromPath(detail.pathname),
    }),
    {
      valid: true,
      ...input,
    }
  )
})

test("six official products retain their canonical identities and labels", () => {
  assert.deepEqual(PRODUCTS, {
    wow: "正式服",
    wow_classic: "经典进度服",
    wow_classic_era: "经典旧世",
    wowf: "无限服",
    wow_classic_titan: "时光服",
    wow_anniversary: "燃烧远征周年服",
  })
  for (const product of Object.keys(PRODUCTS)) {
    const params = { product, query: "35", page: 2, runId: "42" }
    const href = new URL(itemDetailHref(35, params), "https://example.invalid")
    assert.equal(href.pathname, "/" + slugs[product] + "/items/35")
    assert.equal(href.searchParams.has("product"), false)
    assert.equal(href.searchParams.get("runId"), "42")
    assert.equal(productFromPath(href.pathname), product)
    assert.equal(
      parseItemList({
        ...Object.fromEntries(href.searchParams),
        product: productFromPath(href.pathname),
      }).product,
      product
    )
    // The JSON API still accepts the original product ID via a query parameter.
    assert.equal(parseItemList({ product }).product, product)
  }
  assert.equal(parseItemList({ product: "wow_classic_era_ptr" }).valid, false)
})

test("six slugs form a strict reversible mapping and canonical paths", () => {
  assert.deepEqual(Object.keys(slugs), Object.keys(PRODUCTS))
  assert.equal(new Set(Object.values(slugs)).size, 6)
  for (const [product, slug] of Object.entries(slugs)) {
    assert.equal(productSlug(product), slug)
    assert.equal(productFromSlug(slug), product)
    assert.equal(productFromPath("/" + slug), product)
    assert.equal(productFromPath("/" + slug + "/items"), product)
    assert.equal(productFromPath("/" + slug + "/items/25"), product)
    assert.equal(productPath("/", product), "/" + slug)
    assert.equal(productPath("/items", product), "/" + slug + "/items")
    assert.equal(productPath("/items/25", product), "/" + slug + "/items/25")
    assert.equal(productHref("/", product), "/" + slug)
    const switched = new URL(
      productHref("/items", product, "literal%_! & +"),
      "https://example.invalid"
    )
    assert.equal(switched.pathname, "/" + slug + "/items")
    assert.deepEqual([...switched.searchParams], [["q", "literal%_! & +"]])
    assert.equal(switched.searchParams.has("product"), false)
  }
  for (const invalid of [
    undefined,
    null,
    0,
    ["classic"],
    "",
    "wow",
    "CLASSIC",
    "classic/",
    "__proto__",
    "constructor",
    "../classic",
  ]) {
    assert.equal(productFromSlug(invalid), undefined, String(invalid))
  }
  for (const path of [
    "/",
    "/items",
    "/unknown",
    "/unknown/items",
    "/CLASSIC/items",
  ]) {
    assert.equal(productFromPath(path), undefined, path)
  }
})

test("canonical query scope rejects conflict and duplicate values; redirects preserve effective query", () => {
  assert.deepEqual(parseCanonicalProductQuery("wow_classic", undefined), {
    valid: true,
    redirect: false,
  })
  assert.deepEqual(parseCanonicalProductQuery("wow_classic", "wow_classic"), {
    valid: true,
    redirect: true,
  })
  for (const invalid of [
    "wow",
    "",
    "__proto__",
    ["wow_classic", "wow_classic"],
    ["wow_classic", "wow"],
  ]) {
    assert.deepEqual(
      parseCanonicalProductQuery("wow_classic", invalid),
      { valid: false },
      JSON.stringify(invalid)
    )
  }
  const params = {
    product: "wow_classic",
    q: "literal%_! & +",
    quality: "0",
    classId: "2",
    page: "3",
    pageSize: "5",
    runId: "42",
  }
  for (const path of ["/", "/items", "/items/25"]) {
    const href = new URL(
      canonicalProductHref(path, "wow_classic", params),
      "https://example.invalid"
    )
    assert.equal(href.pathname, path === "/" ? "/classic" : "/classic" + path)
    assert.deepEqual(
      Object.fromEntries(href.searchParams),
      Object.fromEntries(
        Object.entries(params).filter(([key]) => key !== "product")
      )
    )
    assert.equal(href.searchParams.has("product"), false)
  }
  // Redirects must not erase malformed non-product values, which the existing
  // canonical validation should reject instead of silently changing the query.
  const repeated = new URL(
    canonicalProductHref("/items", "wow_classic", {
      product: "wow_classic",
      q: ["25", "26"],
      page: "0",
    }),
    "https://example.invalid"
  )
  assert.deepEqual(repeated.searchParams.getAll("q"), ["25", "26"])
  assert.equal(repeated.searchParams.get("page"), "0")
  assert.equal(repeated.searchParams.has("product"), false)
})
