import assert from "node:assert/strict"
import { test } from "node:test"
import { PRODUCTS } from "@workspace/database/products"
import { parseSearchQuery } from "./search-query.ts"
import { canonicalHref, parsePageScope, productHref } from "./product-query.ts"
import {
  itemDetailHref,
  itemListHref,
  parseItemId,
  parseItemList,
} from "./item-query.ts"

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
    product: "wowf",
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
    product: [
      "",
      "WOW",
      "wow",
      "wow_classic",
      "wow_classic_era",
      "wow_classic_titan",
      "wow_anniversary",
      "wowt",
      "__proto__",
      ["wowf", "wowf"],
    ],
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
    itemListHref({ product: "wowf", query: "", page: 1, pageSize: 20 }),
    "/items"
  )
  assert.equal(
    itemDetailHref(25, { product: "wowf", page: 1, pageSize: 20 }),
    "/items/25"
  )
  const input = {
    product: "wowf",
    query: "literal%_! & +",
    quality: 0,
    classId: 2,
    page: 3,
    pageSize: 5,
    runId: "42",
  }
  const list = new URL(itemListHref(input), "https://example.invalid")
  const detail = new URL(itemDetailHref(25, input), "https://example.invalid")
  assert.equal(list.pathname, "/items")
  assert.equal(detail.pathname, "/items/25")
  assert.equal(list.searchParams.has("product"), false)
  assert.equal(detail.searchParams.has("product"), false)
  assert.equal(detail.search, list.search)
  assert.deepEqual(
    parseItemList({
      ...Object.fromEntries(list.searchParams),
      product: "wowf",
    }),
    {
      valid: true,
      ...input,
    }
  )
  assert.deepEqual(
    parseItemList({
      ...Object.fromEntries(detail.searchParams),
      product: "wowf",
    }),
    {
      valid: true,
      ...input,
    }
  )
})

test("only Forever accepted by API and stable page paths", () => {
  assert.deepEqual(PRODUCTS, { wowf: "无限服" })
  for (const value of [
    "wow",
    "wow_classic",
    "wow_classic_era",
    "wow_classic_titan",
    "wow_anniversary",
    "invalid",
    ["wowf", "wowf"],
  ]) {
    assert.equal(parseItemList({ product: value }).valid, false)
    assert.equal(parsePageScope({ product: value }).valid, false)
  }
  assert.deepEqual(parsePageScope({}), { valid: true, product: "wowf" })
  assert.deepEqual(parsePageScope({ product: "wowf" }), {
    valid: true,
    product: "wowf",
  })
  assert.equal(parsePageScope({ build: "1.60.1.71542" }).valid, false)
  assert.equal(parseItemList({ build: "1.60.1.71542" }).valid, true)
  assert.equal(productHref("/", "wowf"), "/")
  assert.equal(productHref("/items", "wowf", "25"), "/items?q=25")
})
test("legacy redirect preserves filters and drops only validated scope", () => {
  const values = {
    product: "wowf",
    q: "literal%_! & +",
    quality: "0",
    classId: "2",
    page: "3",
    pageSize: "5",
    runId: "42",
  }
  for (const path of ["/", "/items", "/items/25"]) {
    const href = new URL(canonicalHref(path, values), "https://example.invalid")
    assert.equal(href.pathname, path)
    assert.deepEqual(
      Object.fromEntries(href.searchParams),
      Object.fromEntries(
        Object.entries(values).filter(([k]) => k !== "product")
      )
    )
  }
  const repeated = new URL(
    canonicalHref("/items", { product: "wowf", q: ["25", "26"], page: "0" }),
    "https://example.invalid"
  )
  assert.deepEqual(repeated.searchParams.getAll("q"), ["25", "26"])
  assert.equal(repeated.searchParams.get("page"), "0")
})
