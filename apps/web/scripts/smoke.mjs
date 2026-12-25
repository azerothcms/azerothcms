import assert from "node:assert/strict"
import process from "node:process"
import { PRODUCTS } from "@workspace/database/products"

const base = process.argv[2] ?? "http://127.0.0.1:3100"
const cases = [
  ["/", ["AzerothCMS"]],
  ["/items?q=25", ["破损的短剑", "ID 25"]],
  ["/items?q=" + encodeURIComponent("破损的短剑"), ["破损的短剑", "ID 25"]],
  [
    "/items?q=" + encodeURIComponent("不存在的物品azcmsvalidation"),
    ["没有找到匹配的物品"],
  ],
  ["/items?q=4294967296", ["搜索条件无效"]],
]
async function page(path) {
  const response = await fetch(new URL(path, base))
  const html = (await response.text())
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
  const visible = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")
  assert.equal(response.status, 200, path)
  return { html, visible }
}

const selectedProduct = (html) => html.match(/\bdata-product="([^"]+)"/)?.[1]
const hiddenProduct = (html, product) =>
  [...html.matchAll(/<input\b[^>]*>/gi)].some(
    ([tag]) =>
      tag.includes('type="hidden"') &&
      tag.includes('name="product"') &&
      tag.includes('value="' + product + '"')
  )

for (const [path, markers] of cases) {
  const { visible, html } = await page(path)
  for (const marker of markers)
    assert.ok(visible.includes(marker), path + ": " + marker)
  if (path === "/" || path === "/items?q=25")
    assert.equal(selectedProduct(html), "wow", "default product")
  console.log("PASS", path)
}

const invalid = "\u65e0\u6548\u7684\u6e38\u620f\u7248\u672c"
const unpublished =
  "\u6682\u65e0\u5df2\u53d1\u5e03\u7684\u7269\u54c1\u6570\u636e"
for (const productParam of [
  "product=bad",
  "product=__proto__",
  "product=wow&product=wow",
]) {
  for (const pagePath of ["/?", "/items?q=25&"]) {
    const path = pagePath + productParam
    const result = await page(path)
    assert.ok(result.visible.includes(invalid), path + ": invalid product")
    assert.equal(
      selectedProduct(result.html),
      undefined,
      path + ": no fallback"
    )
    console.log("PASS", path)
  }
}

const publishedProducts = new Map()
for (const product of Object.keys(PRODUCTS)) {
  const home = await page("/?product=" + product)
  const results = await page("/items?product=" + product + "&q=25")
  const marker = selectedProduct(home.html)
  publishedProducts.set(product, Boolean(marker))
  if (marker) {
    assert.equal(marker, product)
    assert.equal(selectedProduct(results.html), product)
    assert.match(home.visible, /\b\d+\.\d+\.\d+\.\d+\b/)
    assert.match(results.visible, /\b\d+\.\d+\.\d+\.\d+\b/)
    assert.ok(!results.visible.includes(unpublished))
  } else {
    // A real import can be published after today; never assume which other
    // products are absent, but reject any accidental default-product fallback.
    assert.notEqual(product, "wow", "default release is required")
    assert.ok(home.visible.includes(unpublished), product + ": not ready")
    assert.ok(results.visible.includes(unpublished), product + ": not ready")
    assert.equal(selectedProduct(results.html), undefined)
  }
  if (product !== "wow") {
    assert.ok(
      hiddenProduct(home.html, product),
      product + ": homepage form scope"
    )
    assert.ok(
      hiddenProduct(results.html, product),
      product + ": results form scope"
    )
  }
  console.log("PASS product scope", product, marker ? "ready" : "not ready")
}

for (const path of ["/", "/items?q=25"]) {
  const { html } = await page(path)
  const options = new Map()
  for (const [, tag, content] of html.matchAll(
    /<a\b([^>]*)>([\s\S]*?)<\/a>/g
  )) {
    const code = tag.match(/\bdata-product-option="([^"]+)"/)?.[1]
    if (!code) continue
    const state = tag.match(/\bdata-release-state="([^"]+)"/)?.[1]
    const href = tag.match(/\bhref="([^"]+)"/)?.[1]
    assert.ok(href, "product navigation href")
    assert.ok(!options.has(code), "no repeated product navigation option")
    options.set(code, state)
    const target = new URL(href.replace(/&amp;/g, "&"), base)
    assert.equal(target.searchParams.get("product") ?? "wow", code)
    assert.equal(target.pathname, path.startsWith("/items") ? "/items" : "/")
    assert.equal(
      target.searchParams.get("q"),
      path.startsWith("/items") ? "25" : null
    )
    const label = decodeHtml(content.replace(/<[^>]*>/g, ""))
    assert.ok(label.includes(PRODUCTS[code]), code + ": canonical product name")
    if (publishedProducts.get(code)) {
      assert.equal(state, "published")
      assert.match(label, /\b\d+\.\d+\.\d+\.\d+\b/)
    } else {
      assert.equal(state, "not-ready")
      assert.ok(
        label.includes("准备中"),
        code + ": published version not fabricated"
      )
      assert.doesNotMatch(label, /\b\d+\.\d+\.\d+\.\d+\b/)
    }
  }
  assert.deepEqual([...options.keys()].sort(), Object.keys(PRODUCTS).sort())
  console.log("PASS complete official product navigation", path)
}

const health = await fetch(new URL("/api/health", base))
assert.equal(health.status, 200)
assert.match(health.headers.get("cache-control") ?? "", /no-store/i)
assert.deepEqual(await health.json(), { status: "ok" })
console.log("PASS /api/health")

async function api(path, status = 200) {
  const response = await fetch(new URL(path, base))
  assert.equal(response.status, status, path)
  assert.match(response.headers.get("cache-control") ?? "", /no-store/i, path)
  const body = await response.json()
  console.log("PASS API", response.status, path)
  return body
}

async function apiError(path, status, code, field) {
  const { error } = await api(path, status)
  assert.equal(error?.code, code, path)
  if (field !== undefined) assert.equal(error.field, field, path)
  assert.equal(typeof error.message, "string", path)
  assert.ok(error.message.length, path)
}

function assertRelease(body, product, previous) {
  assert.equal(body.product, product)
  assert.equal(body.locale, "zhCN")
  assert.match(body.version, /^\d+\.\d+\.\d+\.\d+$/)
  assert.equal(typeof body.runId, "string")
  assert.match(body.runId, /^[1-9]\d*$/)
  if (previous) {
    assert.equal(body.runId, previous.runId)
    assert.equal(body.version, previous.version)
  }
}

function assertItemDetail(detail, summary) {
  assert.ok(Object.hasOwn(detail, "details"), "detail extends old fields")
  assert.equal(
    Object.hasOwn(summary, "details"),
    false,
    "list API remains unchanged"
  )
  assertExtendedShape(detail.details)
  assertLabelFields(detail)
  assertLabelFields(summary)
  for (const key of [
    "id",
    "name",
    "iconFileDataId",
    "qualityId",
    "baseItemLevel",
    "classId",
    "subclassId",
    "className",
    "subclassName",
    "qualityName",
  ]) {
    assert.equal(detail[key], summary[key], key)
  }
  for (const key of [
    "iconFileDataId",
    "qualityId",
    "baseItemLevel",
    "classId",
    "subclassId",
    "inventoryType",
  ]) {
    assert.ok(detail[key] === null || Number.isInteger(detail[key]), key)
  }
}

const first = await api("/api/items?pageSize=3")
assertRelease(first, "wow")
assert.equal(first.page, 1)
assert.equal(first.pageSize, 3)
assert.equal(first.hasMore, true)
assert.equal(first.items.length, 3)
const pinned = "&runId=" + first.runId
const second = await api("/api/items?page=2&pageSize=3" + pinned)
assertRelease(second, "wow", first)
assert.equal(second.page, 2)
assert.equal(second.pageSize, 3)
assert.equal(second.items.length, 3)
const sortedIds = [...first.items, ...second.items].map((item) => item.id)
assert.deepEqual(
  sortedIds,
  [...new Set(sortedIds)].sort((a, b) => a - b)
)

const readyDetails = new Map()
const readySamples = new Map()
const readyVersions = new Map()
for (const [product, ready] of publishedProducts) {
  const scope = "product=" + product
  if (!ready) {
    await apiError("/api/items?" + scope, 503, "DATA_NOT_READY")
    await apiError("/api/items/25?" + scope, 503, "DATA_NOT_READY")
    continue
  }
  const result = await api("/api/items?q=25&" + scope)
  assertRelease(result, product)
  readyVersions.set(product, result.version)
  assert.equal(result.page, 1)
  assert.equal(result.pageSize, 20)
  assert.equal(result.hasMore, false)
  assert.ok(result.items.length <= 1)
  if (product === "wow") assert.equal(result.items.length, 1)
  const detailPath = "/api/items/25?" + scope + "&runId=" + result.runId
  if (result.items.length) {
    assert.equal(result.items[0].id, 25)
    const detail = await api(detailPath)
    assertRelease(detail, product, result)
    assertItemDetail(detail.item, result.items[0])
    readyDetails.set(product, result.runId)
    readySamples.set(product, detail.item)
  } else {
    await apiError(detailPath, 404, "ITEM_NOT_FOUND", "id")
  }
  if (product !== "wow") {
    assert.notEqual(result.runId, first.runId)
    await apiError(
      "/api/items?" + scope + pinned,
      409,
      "VERSION_CHANGED",
      "runId"
    )
    await apiError(
      "/api/items/25?" + scope + pinned,
      409,
      "VERSION_CHANGED",
      "runId"
    )
  }
}

const exact = await api("/api/items/25?locale=zhCN&runId=" + first.runId)
assertRelease(exact, "wow", first)
assert.equal(exact.item.id, 25)
const candidate =
  exact.item.qualityId !== null && exact.item.classId !== null
    ? exact.item
    : (await api("/api/items?pageSize=100" + pinned)).items.find(
        (item) => item.qualityId !== null && item.classId !== null
      )
assert.ok(candidate, "actual filterable item")
const filterParams =
  "q=" +
  candidate.id +
  "&quality=" +
  candidate.qualityId +
  "&classId=" +
  candidate.classId
const filtered = await api("/api/items?" + filterParams + pinned)
assertRelease(filtered, "wow", first)
assert.deepEqual(
  filtered.items.map((item) => item.id),
  [candidate.id]
)
assert.equal(filtered.hasMore, false)
const wrongQuality = candidate.qualityId === 0 ? 1 : 0
assert.deepEqual(
  (
    await api(
      "/api/items?q=" +
        candidate.id +
        "&quality=" +
        wrongQuality +
        "&classId=" +
        candidate.classId +
        pinned
    )
  ).items,
  []
)
const zero = await api("/api/items?quality=0&pageSize=3" + pinned)
assert.ok(zero.items.every((item) => item.qualityId === 0))
const literal = await api("/api/items?q=" + encodeURIComponent("%_!") + pinned)
assert.ok(literal.items.every((item) => item.name?.startsWith("%_!")))
const missing = await api("/api/items?q=4294967295" + pinned)
assert.deepEqual(missing.items, [])
assert.equal(missing.hasMore, false)
await apiError(
  "/api/items/4294967295?runId=" + first.runId,
  404,
  "ITEM_NOT_FOUND",
  "id"
)

const stale = first.runId === "1" ? "2" : "1"
await apiError(
  "/api/items?page=2&runId=" + stale,
  409,
  "VERSION_CHANGED",
  "runId"
)
await apiError("/api/items/25?runId=" + stale, 409, "VERSION_CHANGED", "runId")
for (const [params, field] of [
  ["product=__proto__", "product"],
  ["product=wow&product=wow", "product"],
  ["locale=enUS", "locale"],
  ["locale=zhCN&locale=zhCN", "locale"],
  ["q=0", "q"],
  ["q=25&q=25", "q"],
  ["page=0", "page"],
  ["page=", "page"],
  ["page=1e2", "page"],
  ["page=10001", "page"],
  ["pageSize=101", "pageSize"],
  ["pageSize=20&pageSize=20", "pageSize"],
  ["quality=-1", "quality"],
  ["classId=4294967296", "classId"],
  ["quality=", "quality"],
  ["runId=0", "runId"],
  ["runId=1&runId=1", "runId"],
]) {
  await apiError("/api/items?" + params, 400, "INVALID_ARGUMENT", field)
}
for (const id of ["0", "4294967296", "1e3"]) {
  await apiError("/api/items/" + id, 400, "INVALID_ARGUMENT", "id")
}

const localLinks = (html) =>
  [...html.matchAll(/\bhref="([^"]+)"/g)]
    .map((match) => new URL(match[1].replace(/&amp;/g, "&"), base))
    .filter((url) => url.origin === new URL(base).origin)
for (const [product, runId] of readyDetails) {
  if (product === "wow") continue
  const scopedList = await page("/items?q=25&product=" + product)
  const scopedLink = localLinks(scopedList.html).find(
    (url) => url.pathname === "/items/25"
  )
  assert.ok(scopedLink, product + ": detail link")
  assert.equal(scopedLink.searchParams.get("product"), product)
  assert.equal(scopedLink.searchParams.get("runId"), runId)
  const scopedDetail = await page(scopedLink.pathname + scopedLink.search)
  assert.equal(selectedProduct(scopedDetail.html), product)
  assert.ok(
    localLinks(scopedDetail.html).some(
      (url) =>
        url.pathname === "/items" &&
        url.searchParams.get("product") === product &&
        url.searchParams.get("q") === "25" &&
        url.searchParams.get("runId") === runId
    ),
    product + ": detail back scope"
  )
  console.log("PASS scoped detail links", product)
}
const listHtml = await page("/items?pageSize=3" + pinned)
const next = localLinks(listHtml.html).find(
  (url) => url.pathname === "/items" && url.searchParams.get("page") === "2"
)
assert.ok(next, "next page link")
assert.equal(next.searchParams.get("runId"), first.runId)
assert.equal(next.searchParams.get("pageSize"), "3")
const secondHtml = await page(next.pathname + next.search)
const detailLink = localLinks(secondHtml.html).find(
  (url) => url.pathname === "/items/" + second.items[0].id
)
assert.ok(detailLink, "page 2 detail link")
assert.equal(detailLink.searchParams.get("page"), "2")
assert.equal(detailLink.searchParams.get("runId"), first.runId)
const detailHtml = await page(detailLink.pathname + detailLink.search)
assert.equal(selectedProduct(detailHtml.html), "wow")
assert.ok(detailHtml.visible.includes(String(second.items[0].id)))
assert.ok(
  localLinks(detailHtml.html).some(
    (url) =>
      url.pathname === "/items" &&
      url.searchParams.get("page") === "2" &&
      url.searchParams.get("pageSize") === "3" &&
      url.searchParams.get("runId") === first.runId
  ),
  "detail back link pins page 2"
)
const filterHtml = await page("/items?" + filterParams + pinned)
const filteredDetail = localLinks(filterHtml.html).find(
  (url) => url.pathname === "/items/" + candidate.id
)
assert.ok(filteredDetail, "filtered detail link")
for (const [param, value] of new URLSearchParams(filterParams + pinned))
  assert.equal(filteredDetail.searchParams.get(param), value, param)
const filterDetailHtml = await page(
  filteredDetail.pathname + filteredDetail.search
)
assert.ok(
  localLinks(filterDetailHtml.html).some(
    (url) =>
      url.pathname === "/items" &&
      [...new URLSearchParams(filterParams + pinned)].every(
        ([param, value]) => url.searchParams.get(param) === value
      )
  ),
  "detail back link preserves filters"
)
for (const path of ["/items?q=25&runId=" + stale, "/items/25?runId=" + stale]) {
  const html = await page(path)
  assert.ok(
    html.visible.includes("\u6e38\u620f\u7248\u672c\u5df2\u53d8\u66f4"),
    path
  )
}
assert.ok(
  (await page("/items/4294967295")).visible.includes(
    "\u672a\u627e\u5230\u7269\u54c1"
  )
)
assert.ok(
  (await page("/items/0")).visible.includes("\u65e0\u6548\u7684\u7269\u54c1 ID")
)
console.log("PASS pagination links, filtered detail, stale and missing states")

const labelFields = [
  ["qualityName", "qualityId", "品质", "quality"],
  ["className", "classId", "类别", "classId"],
  ["subclassName", "subclassId", "子类别", null],
]

function assertLabelFields(item) {
  for (const [name, id] of [
    ["qualityName", "qualityId"],
    ["className", "classId"],
    ["subclassName", "subclassId"],
  ]) {
    assert.ok(item[id] === null || Number.isInteger(item[id]), id)
    assert.ok(
      item[name] === null ||
        (typeof item[name] === "string" && item[name].trim().length > 0),
      name
    )
    if (item[id] === null) assert.equal(item[name], null, name)
  }
}

function decodeHtml(value) {
  const entities = {
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&#x27;": "'",
  }
  return value.replace(
    /&amp;|&lt;|&gt;|&quot;|&#x27;/g,
    (entity) => entities[entity]
  )
}

function filterOptions(html, field) {
  const select = html.match(
    new RegExp(
      '<select\\b[^>]*\\bid="' + field + '"[^>]*>([\\s\\S]*?)</select>'
    )
  )
  if (!select) {
    const numeric = [...html.matchAll(/<input\b[^>]*>/g)].find(
      ([tag]) =>
        tag.includes('id="' + field + '"') && tag.includes('type="number"')
    )
    assert.ok(numeric, field + ": numeric fallback")
    return null
  }
  const options = new Map()
  for (const [, value, text] of select[1].matchAll(
    /<option\b[^>]*\bvalue="([^"]*)"[^>]*>([\s\S]*?)<\/option>/g
  ))
    options.set(value, decodeHtml(text))
  assert.equal(options.get(""), "不限", field + ": no constraint choice")
  return options
}

for (const [product, sample] of readySamples) {
  const runId = readyDetails.get(product)
  const scope = "product=" + product + "&runId=" + runId
  const listing = await page("/items?q=25&" + scope)
  const detail = await page("/items/25?" + scope)
  for (const [name, id, label, field] of labelFields) {
    const text = sample[name] ?? sample[id] ?? "未知"
    assert.ok(
      decodeHtml(listing.visible).includes(label + " " + text),
      product + ": list label or raw ID " + name
    )
    const displayed =
      sample[name] !== null && sample[id] !== null
        ? sample[name] + "（ID " + sample[id] + "）"
        : text
    assert.ok(
      decodeHtml(detail.visible).includes(label + " ID " + displayed),
      product + ": detail label or raw ID " + name
    )
    if (!field) continue
    const options = filterOptions(listing.html, field)
    if (sample[name] !== null) {
      assert.ok(options, product + ": current-run options " + field)
      assert.equal(
        options.get(String(sample[id])),
        sample[name] + "（ID " + sample[id] + "）"
      )
    } else if (options && sample[id] !== null) {
      assert.equal(
        options.has(String(sample[id])),
        false,
        product + ": no invented label"
      )
    }
  }
  const otherRun = runId === first.runId ? stale : first.runId
  const staleList = await page(
    "/items?q=25&product=" + product + "&runId=" + otherRun
  )
  assert.equal(selectedProduct(staleList.html), undefined)
  assert.equal(
    filterOptions(staleList.html, "quality"),
    null,
    "stale scope cannot expose current-run quality options"
  )
  assert.equal(
    filterOptions(staleList.html, "classId"),
    null,
    "stale scope cannot expose current-run class options"
  )
  console.log("PASS release label presentation and options", product)
}

const currentFilters = await page("/items?q=25" + pinned)
const unknownValues = {}
for (const field of ["quality", "classId"]) {
  const options = filterOptions(currentFilters.html, field)
  let id = 4294967295
  while (options?.has(String(id))) id--
  assert.ok(id >= 0)
  unknownValues[field] = String(id)
}
const unknownFilter = await page(
  "/items?" + new URLSearchParams(unknownValues).toString() + pinned
)
for (const field of ["quality", "classId"]) {
  const unknown = unknownValues[field]
  const options = filterOptions(unknownFilter.html, field)
  if (options) {
    assert.equal(
      options.get(unknown),
      "ID " + unknown + "（未映射）",
      field + ": unknown numeric filter retained"
    )
  } else {
    assert.ok(
      [...unknownFilter.html.matchAll(/<input\b[^>]*>/g)].some(
        ([tag]) =>
          tag.includes('id="' + field + '"') &&
          tag.includes('value="' + unknown + '"')
      ),
      field + ": raw numeric filter retained"
    )
  }
}
console.log("PASS unknown label numeric fallback")

function assertExtendedShape(details) {
  if (details === null) return
  assert.ok(details && typeof details === "object" && !Array.isArray(details))
  for (const field of [
    "requiredLevel",
    "stackable",
    "maxCount",
    "buyPrice",
    "sellPrice",
    "vendorStackCount",
    "maxDurability",
    "itemDelay",
  ]) {
    assert.ok(
      details[field] === null || Number.isInteger(details[field]),
      field
    )
  }
  for (const field of [
    "buyPrice",
    "sellPrice",
    "vendorStackCount",
    "maxDurability",
    "itemDelay",
  ]) {
    assert.ok(details[field] === null || details[field] >= 0, field)
  }
  assert.ok(
    details.description === null || typeof details.description === "string"
  )
}

const expectedId25 = {
  wow: ["12.1.7.71586", 18, 3, 2600, null],
  wow_classic: ["5.5.4.71317", 18, 3, 1900, 20],
  wow_classic_era: ["1.15.9.71313", 35, 7, 1900, 20],
  wowf: ["1.60.1.71619", 35, 7, 1900, null],
  wow_classic_titan: ["3.80.2.71312", 36, 7, 1900, 20],
  wow_anniversary: ["2.5.6.71321", 36, 7, 1900, 20],
}

const extendedFields = [
  ["requiredLevel", "需求等级"],
  ["stackable", "堆叠数量"],
  ["maxCount", "携带上限"],
  ["buyPrice", "基础购买价", "copper"],
  ["sellPrice", "基础出售价", "copper"],
  ["vendorStackCount", "商人堆叠量"],
  ["maxDurability", "最大耐久"],
  ["itemDelay", "攻击间隔", "delay"],
]

for (const [product, sample] of readySamples) {
  const runId = readyDetails.get(product)
  const details = sample.details
  const [version, buyPrice, sellPrice, itemDelay, maxDurability] =
    expectedId25[product] ?? []
  if (version === readyVersions.get(product)) {
    assert.ok(details, product + ": verified ID25 details backfilled")
    assert.deepEqual(
      [
        details.buyPrice,
        details.sellPrice,
        details.itemDelay,
        details.maxDurability,
        details.description,
      ],
      [buyPrice, sellPrice, itemDelay, maxDurability, ""],
      product + ": exact known build detail values"
    )
  }
  const detail = await page("/items/25?product=" + product + "&runId=" + runId)
  const visible = decodeHtml(detail.visible)
  if (details === null) {
    assert.ok(detail.html.includes('data-item-details="not-ready"'))
    assert.ok(visible.includes("当前批次尚未同步扩展物品详情"))
    assert.ok(!visible.includes("基础购买价"))
  } else {
    assert.ok(detail.html.includes('data-item-details="ready"'))
    for (const [field, label, unit] of extendedFields) {
      const value = details[field]
      const expected =
        value === null
          ? "未知"
          : unit === "copper"
            ? value + " 铜币"
            : unit === "delay"
              ? value / 1000 + " 秒（" + value + " 毫秒）"
              : value < 0
                ? value + "（原始值，含义未确认）"
                : String(value)
      assert.ok(
        visible.includes(label + " " + expected),
        product + ": " + field + " display"
      )
    }
    if (details.description === null) assert.ok(visible.includes("说明未同步"))
    else if (details.description === "")
      assert.ok(visible.includes("源数据未提供说明"))
    else
      assert.ok(
        visible.includes(details.description.replace(/\s+/g, " ").trim())
      )
  }
  const oldRun = runId === first.runId ? stale : first.runId
  const staleDetail = await page(
    "/items/25?product=" + product + "&runId=" + oldRun
  )
  assert.equal(
    selectedProduct(staleDetail.html),
    undefined,
    product + ": stale data hidden"
  )
  assert.ok(
    !staleDetail.html.includes("data-item-details="),
    product + ": no cross-run details"
  )
  console.log(
    "PASS extended detail source values, missing/zero/negative and stale state",
    product
  )
}

for (const product of ["wow_classic_titan", "wow_anniversary"]) {
  if (!publishedProducts.get(product)) continue
  const version = readyVersions.get(product)
  const exactVersion = expectedId25[product][0] === version
  if (exactVersion) {
    const sample = readySamples.get(product)
    assert.ok(sample?.details, product + ": known build ID25 available")
    assert.deepEqual(
      [
        sample.iconFileDataId,
        sample.qualityId,
        sample.baseItemLevel,
        sample.inventoryType,
        sample.classId,
        sample.subclassId,
        sample.details.requiredLevel,
        sample.details.stackable,
        sample.details.maxCount,
        sample.details.vendorStackCount,
      ],
      [135274, 1, 2, 21, 2, 7, 1, 1, 0, 1],
      product + ": known build raw ID25 attributes"
    )
  }

  const listing = await api("/api/items?q=35&product=" + product)
  assertRelease(listing, product)
  assert.equal(listing.version, version)
  if (exactVersion)
    assert.equal(listing.items.length, 1, product + ": known build ID35")
  if (!listing.items.length) continue
  const detail = await api(
    "/api/items/35?product=" + product + "&runId=" + listing.runId
  )
  assertRelease(detail, product, listing)
  assertItemDetail(detail.item, listing.items[0])
  assert.equal(detail.item.id, 35)
  const details = detail.item.details
  if (exactVersion) {
    assert.ok(details, product + ": verified ID35 details backfilled")
    assert.deepEqual(
      [
        detail.item.iconFileDataId,
        detail.item.qualityId,
        detail.item.baseItemLevel,
        detail.item.inventoryType,
        details.buyPrice,
        details.sellPrice,
        details.maxDurability,
        details.itemDelay,
      ],
      [135145, 1, 2, 17, 48, 9, 25, 2900],
      product + ": exact known build ID35 values"
    )
  }
  const html = await page(
    "/items/35?product=" + product + "&runId=" + listing.runId
  )
  assert.equal(selectedProduct(html.html), product)
  if (details !== null) {
    const visible = decodeHtml(html.visible)
    for (const [label, value] of [
      [
        "基础购买价",
        details.buyPrice === null ? "未知" : details.buyPrice + " 铜币",
      ],
      [
        "基础出售价",
        details.sellPrice === null ? "未知" : details.sellPrice + " 铜币",
      ],
      ["最大耐久", details.maxDurability ?? "未知"],
      [
        "攻击间隔",
        details.itemDelay === null
          ? "未知"
          : details.itemDelay / 1000 + " 秒（" + details.itemDelay + " 毫秒）",
      ],
    ])
      assert.ok(
        visible.includes(label + " " + value),
        product + ": ID35 detail " + label
      )
  } else assert.ok(html.html.includes('data-item-details="not-ready"'))
  await apiError(
    "/api/items/35?product=" + product + pinned,
    409,
    "VERSION_CHANGED",
    "runId"
  )
  console.log(
    "PASS new product ID35 list/detail isolation and source values",
    product
  )
}
