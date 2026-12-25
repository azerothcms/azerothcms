import assert from "node:assert/strict"
import { test } from "node:test"
import {
  historyItemUrl,
  validHistoryItem,
  loadHistoryItem,
} from "./item-history.ts"
const build = { version: "1.60.1.71542", runId: "33" }
const item = {
  id: 25,
  name: "历史名称",
  className: "武器",
  subclassName: "单手剑",
  qualityName: "普通",
  inventoryTypeName: "主手",
  iconFileDataId: 135274,
  qualityId: 1,
  baseItemLevel: 2,
  classId: 2,
  subclassId: 7,
  inventoryType: 21,
  details: null,
}
const data = {
  product: "wowf",
  locale: "zhCN",
  version: build.version,
  runId: build.runId,
  item,
}
test("history requests only same-origin exact Build and published run", () => {
  assert.equal(
    historyItemUrl(25, build),
    "/api/items/25?product=wowf&build=1.60.1.71542&runId=33"
  )
  assert.throws(() => historyItemUrl(0, build))
  assert.throws(() => historyItemUrl(25, { version: "71542", runId: "33" }))
  assert.throws(() => historyItemUrl(25, { ...build, runId: "0" }))
  for (const wrong of [
    { ...data, version: "1.60.1.71619" },
    { ...data, runId: "12" },
    { ...data, product: "wow" },
    { ...data, locale: "enUS" },
    { ...data, item: { ...item, id: 26 } },
    { ...data, item: { ...item, details: { damageRanges: [] } } },
  ])
    assert.equal(validHistoryItem(wrong, 25, build), false)
  assert.equal(validHistoryItem(data, 25, build), true)
})
test("history response states never coerce current data into selected build", async () => {
  const signal = new AbortController().signal
  let options
  const ready = await loadHistoryItem(25, build, signal, async (url, init) => {
    assert.equal(url, historyItemUrl(25, build))
    options = init
    return Response.json(data)
  })
  assert.deepEqual(ready, { status: "ready", item })
  assert.equal(options.cache, "no-store")
  assert.equal(options.credentials, "omit")
  assert.equal(options.redirect, "error")
  assert.equal(options.signal, signal)
  for (const [status, body, expected] of [
    [404, { error: { code: "ITEM_NOT_FOUND" } }, "missing"],
    [404, { error: { code: "BUILD_NOT_PUBLISHED" } }, "not-published"],
    [409, { error: { code: "VERSION_CHANGED" } }, "changed"],
    [503, {}, "error"],
    [200, { ...data, runId: "12" }, "error"],
  ]) {
    const outcome = await loadHistoryItem(25, build, signal, async () =>
      Response.json(body, { status })
    )
    assert.deepEqual(outcome, { status: expected })
  }
  assert.deepEqual(
    await loadHistoryItem(25, build, signal, async () => {
      throw Error("network")
    }),
    { status: "error" }
  )
})
