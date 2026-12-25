import assert from "node:assert/strict"
import { test } from "node:test"
import { parseSearchQuery } from "./search-query.ts"

test("trims text and rejects malformed or out-of-range searches", () => {
  assert.deepEqual(parseSearchQuery(" 25 "), { valid: true, query: "25" })
  assert.deepEqual(parseSearchQuery(" 破损 "), { valid: true, query: "破损" })
  assert.equal(parseSearchQuery(["25", "26"]).valid, false)
  assert.equal(parseSearchQuery("0").valid, false)
  assert.equal(parseSearchQuery("4294967296").valid, false)
  assert.equal(parseSearchQuery("a".repeat(81)).valid, false)
})
