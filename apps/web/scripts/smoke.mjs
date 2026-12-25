import assert from "node:assert/strict"
import process from "node:process"
import { readFileSync } from "node:fs"
import { PRODUCTS, DEFAULT_PRODUCT } from "@workspace/database/products"

const base = process.argv[2] ?? "http://127.0.0.1:3100"
const version = JSON.parse(
  readFileSync(new URL("../../../package.json", import.meta.url), "utf8")
).version
const product = "wowf"
const home = "/forever"
const list = home + "/items"
const detail = list + "/25"
assert.deepEqual(PRODUCTS, { wowf: "无限服" })
assert.equal(DEFAULT_PRODUCT, product)

const removed = [
  "wow",
  "wow_classic",
  "wow_classic_era",
  "wow_classic_titan",
  "wow_anniversary",
]
const removedSlugs = ["retail", "classic", "era", "titan", "anniversary"]

function decode(text) {
  return text
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
}
function selected(html) {
  return html.match(/\bdata-product="([^"]+)"/)?.[1]
}
function hrefs(html) {
  return [...html.matchAll(/<(?:a|form)\b[^>]*>/gi)]
    .flatMap(([tag]) => {
      const dest = tag.match(/\b(?:href|action)="([^"]+)"/)?.[1]
      return dest ? [new URL(decode(dest), base)] : []
    })
    .filter((url) => url.origin === new URL(base).origin)
}
async function page(path, status = 200) {
  const response = await fetch(new URL(path, base), { redirect: "manual" })
  assert.equal(response.status, status, path)
  const html = (await response.text())
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
  const visible = decode(html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "))
  if (status === 200) {
    assert.ok(visible.includes("AzerothCMS v" + version), path + ": footer")
    for (const url of hrefs(html)) {
      if (url.pathname.startsWith("/api/")) continue
      assert.ok(
        url.pathname === home || url.pathname.startsWith(home + "/"),
        path + ": canonical Forever link " + url.pathname
      )
      assert.equal(url.searchParams.has("product"), false)
    }
    assert.ok(
      !/data-product-option=/.test(html),
      path + ": no product switcher"
    )
  }
  console.log("PASS page", status, path)
  return { html, visible }
}
async function redirect(path, pathname, query = "", status = 308) {
  const response = await fetch(base + path, { redirect: "manual" })
  assert.equal(response.status, status, path)
  const target = new URL(response.headers.get("location"), base)
  assert.equal(target.origin, new URL(base).origin)
  assert.equal(target.pathname, pathname, path)
  assert.deepEqual(
    [...target.searchParams].sort(),
    [...new URLSearchParams(query)].sort(),
    path
  )
  console.log("PASS redirect", status, path)
}
async function api(path, status = 200) {
  const response = await fetch(base + path)
  assert.equal(response.status, status, path)
  assert.match(response.headers.get("cache-control") ?? "", /no-store/i)
  console.log("PASS API", status, path)
  return response.json()
}
async function apiError(path, status, code, field) {
  const result = await api(path, status)
  assert.equal(result.error.code, code, path)
  if (field !== undefined) assert.equal(result.error.field, field, path)
  assert.ok(result.error.message)
}
function metadata(data, expected) {
  assert.equal(data.product, product)
  assert.equal(data.locale, "zhCN")
  assert.match(data.version, /^\d+\.\d+\.\d+\.\d+$/)
  assert.match(data.runId, /^[1-9]\d*$/)
  if (expected) {
    assert.equal(data.version, expected.version)
    assert.equal(data.runId, expected.runId)
  }
}
function assertScopedLink(html, url) {
  const expected = new URL(url, base)
  assert.ok(
    hrefs(html).some(
      (x) => x.pathname === expected.pathname && x.search === expected.search
    ),
    url
  )
}
function assertDetail(result, item) {
  assert.equal(selected(result.html), product)
  assert.ok(result.visible.includes(item.name ?? "物品 #" + item.id))
  assert.ok(!result.visible.includes("图标 FileDataID"))
  assert.match(result.html, /data-icon-state="(?:loading|unavailable)"/)
  assert.match(result.html, /role="img"/)
  assert.ok(
    result.html.includes(
      'data-item-quality="' + (item.qualityId ?? "unknown") + '"'
    )
  )
  assert.ok(result.visible.includes("基础信息"))
  assert.ok(result.visible.includes("获得方式"))
  assert.ok(
    result.visible.includes(
      "装备部位 " +
        (item.inventoryTypeName !== null && item.inventoryType !== null
          ? item.inventoryTypeName + "（ID " + item.inventoryType + "）"
          : (item.inventoryTypeName ?? item.inventoryType ?? "未知"))
    )
  )
  if (item.details === null) {
    assert.ok(!result.html.includes("data-base-dps="))
    return
  }
  const d = item.details
  if (d.bonding === 0) assert.doesNotMatch(result.html, /<dt\b[^>]*>绑定<\/dt>/)
  if (d.damageRanges === null) {
    assert.ok(result.visible.includes("原始基础伤害 未收录"))
    assert.ok(!result.html.includes("data-base-dps="))
  } else {
    assert.equal(d.damageRanges.length, 5)
    for (let i = 0; i < 5; i++) {
      const { min, max } = d.damageRanges[i]
      const text =
        min === null || max === null
          ? "未记录"
          : !Number.isInteger(min) ||
              !Number.isInteger(max) ||
              min < 0 ||
              max < min ||
              max > 65535
            ? "无效原始区间"
            : min + "–" + max
      assert.ok(result.visible.includes("第 " + (i + 1) + " 对：" + text))
    }
    const active = d.damageRanges.filter(
      ({ min, max }) => min !== 0 || max !== 0
    )
    const valid = d.damageRanges.every(
      ({ min, max }) =>
        Number.isInteger(min) &&
        Number.isInteger(max) &&
        min >= 0 &&
        max >= min &&
        max <= 65535
    )
    if (
      valid &&
      active.length === 1 &&
      Number.isInteger(d.itemDelay) &&
      d.itemDelay > 0 &&
      d.itemDelay <= 65535
    ) {
      assert.ok(
        result.html.includes(
          'data-base-dps="' +
            (((active[0].min + active[0].max) * 500) / d.itemDelay).toFixed(2) +
            '"'
        )
      )
    } else assert.ok(!result.html.includes("data-base-dps="))
  }
  for (const [label, value] of [
    ["基础购买价", d.buyPrice],
    ["基础出售价", d.sellPrice],
  ]) {
    if (value !== null && value >= 0)
      assert.ok(result.visible.includes("原始 " + value + " 铜币"), label)
  }
}
async function invalid(path) {
  const x = await page(path)
  assert.ok(x.visible.includes("无效的游戏版本"))
  assert.equal(selected(x.html), undefined)
}

// Default scope and historical URL compatibility.
await redirect("/", home)
await redirect("/items?q=25", list, "q=25")
await redirect("/items/25", detail)
await redirect("/?product=wowf", home)
const filters =
  "q=" +
  encodeURIComponent("破损的短剑 %_! & +") +
  "&quality=0&classId=2&page=3&pageSize=5&runId=42"
await redirect("/items?product=wowf&" + filters, list, filters)
await redirect("/items/25?product=wowf&" + filters, detail, filters)
await redirect(list + "?product=wowf&" + filters, list, filters)
for (const slug of removedSlugs)
  for (const path of [
    "/" + slug,
    "/" + slug + "/items",
    "/" + slug + "/items/25",
    "/" + slug + "/71542/items/25",
  ])
    await page(path, 404)
for (const path of [
  "/unknown-version",
  "/unknown-version/items",
  "/FOREVER/items",
])
  await page(path, 404)
for (const p of [...removed, "bad", "__proto__", "wowf&product=wowf"]) {
  for (const path of ["/", "/items", "/items/25", home, list, detail])
    await invalid(path + "?product=" + p)
  await apiError("/api/items?product=" + p, 400, "INVALID_ARGUMENT", "product")
  await apiError(
    "/api/items/25?product=" + p,
    400,
    "INVALID_ARGUMENT",
    "product"
  )
}

const health = await api("/api/health")
assert.equal(health.status, "ok")
const current = await api("/api/items/25")
metadata(current)
assert.equal(current.item.id, 25)
assert.deepEqual(await api("/api/items/25?product=wowf&locale=zhCN"), current)
const first = await api("/api/items?pageSize=3")
metadata(first, current)
assert.equal(first.items.length, 3)
assert.equal(first.hasMore, true)
const second = await api("/api/items?pageSize=3&page=2&runId=" + first.runId)
metadata(second, current)
const ids = [...first.items, ...second.items].map((x) => x.id)
assert.deepEqual(
  ids,
  [...new Set(ids)].sort((a, b) => a - b)
)
const exact = await api("/api/items?q=25&runId=" + first.runId)
assert.equal(exact.items.length, 1)
assert.equal(exact.items[0].id, 25)
assert.equal(exact.items[0].name, current.item.name)
assert.equal("details" in exact.items[0], false)
assert.equal("inventoryTypeName" in exact.items[0], false)
if (current.item.name) {
  const text = await api(
    "/api/items?q=" + encodeURIComponent(current.item.name)
  )
  assert.ok(text.items.some((x) => x.id === 25))
}
const empty = await api(
  "/api/items?q=" + encodeURIComponent("不存在的物品azcmsvalidation")
)
assert.deepEqual(empty.items, [])
assert.equal(empty.hasMore, false)
for (const id of ["4294967295"]) {
  const res = await api("/api/items?q=" + id)
  if (!res.items.length)
    await apiError("/api/items/" + id, 404, "ITEM_NOT_FOUND")
}
const literal = await api("/api/items?q=" + encodeURIComponent("%_!"))
assert.ok(literal.items.every((x) => x.name?.startsWith("%_!")))
const zero = await api("/api/items?quality=0&pageSize=3")
assert.ok(zero.items.every((x) => x.qualityId === 0))
if (current.item.qualityId !== null && current.item.classId !== null) {
  const match = await api(
    "/api/items?q=25&quality=" +
      current.item.qualityId +
      "&classId=" +
      current.item.classId
  )
  assert.equal(match.items[0]?.id, 25)
}
const wrongRun = current.runId === "1" ? "2" : "1"
for (const path of [
  "/api/items?runId=" + wrongRun,
  "/api/items/25?runId=" + wrongRun,
])
  await apiError(path, 409, "VERSION_CHANGED", "runId")
for (const [field, values] of Object.entries({
  locale: ["enUS", "zhCN&locale=zhCN"],
  q: ["0", "4294967296", "25&q=25"],
  page: ["", "0", "1e2", "10001"],
  pageSize: ["0", "101", "20&pageSize=20"],
  quality: ["", "-1", "0&quality=0"],
  classId: ["4294967296"],
  runId: ["0", "1&runId=1"],
  build: ["", "0", "bad", "1e3", "1.2.3", "1.2.3.4&build=1.2.3.4"],
})) {
  for (const value of values)
    await apiError(
      "/api/items?" + field + "=" + value,
      400,
      "INVALID_ARGUMENT",
      field
    )
}
for (const id of ["0", "4294967296", "1e3"])
  await apiError("/api/items/" + id, 400, "INVALID_ARGUMENT", "id")

// Current pages, result links, paging, stale state and detail fields.
assert.equal(selected((await page(home)).html), product)
const result = await page(list + "?q=25")
assert.equal(selected(result.html), product)
assertScopedLink(result.html, detail + "?q=25&runId=" + current.runId)
const filtered = await page(list + "?pageSize=3")
assertScopedLink(
  filtered.html,
  list + "?page=2&pageSize=3&runId=" + current.runId
)
assert.ok((await page(list + "?q=4294967296")).visible.includes("搜索条件无效"))
assert.ok(
  (
    await page(list + "?q=" + encodeURIComponent("不存在的物品azcmsvalidation"))
  ).visible.includes("没有找到匹配的物品")
)
const detailPage = await page(detail + "?q=25&runId=" + current.runId)
assertDetail(detailPage, current.item)
assertScopedLink(detailPage.html, list + "?q=25&runId=" + current.runId)
const item35 = await api("/api/items/35")
metadata(item35, current)
assertDetail(await page(list + "/35?runId=" + current.runId), item35.item)
if (current.version === "1.60.1.71619") {
  assert.equal(current.item.name, "破损的短剑")
  assert.equal(current.item.iconFileDataId, 135274)
  assert.equal(current.item.baseItemLevel, 2)
  assert.equal(current.item.inventoryTypeName, "主手")
  assert.equal(item35.item.inventoryTypeName, "双手")
  assert.equal(current.item.details.buyPrice, 35)
  assert.equal(current.item.details.sellPrice, 7)
  assert.equal(current.item.details.itemDelay, 1900)
  assert.equal(current.item.details.maxDurability, null)
  assert.equal(current.item.details.damageRanges, null)
  assert.equal(current.item.details.bonding, 0)
}
for (const path of [list, detail]) {
  const stale = await page(path + "?runId=" + wrongRun)
  assert.equal(selected(stale.html), undefined)
  assert.ok(stale.visible.includes("游戏版本已变更"))
}

// A fixed current Build remains a stable path and matches the same data.
const build = current.version
const fixed = home + "/" + build
const fixedDetail = fixed + "/items/25"
assert.deepEqual(
  await api("/api/items/25?build=" + build + "&runId=" + current.runId),
  current
)
assert.equal(selected((await page(fixed)).html), product)
const pinnedHome = await page(fixed)
assertScopedLink(pinnedHome.html, fixed + "/items")
const pinnedList = await page(fixed + "/items?q=25")
assertScopedLink(pinnedList.html, fixedDetail + "?q=25&runId=" + current.runId)
assertScopedLink(
  await page(fixed + "/items?pageSize=3").then((x) => x.html),
  fixed + "/items?page=2&pageSize=3&runId=" + current.runId
)
const pinnedDetail = await page(fixedDetail + "?q=25&runId=" + current.runId)
assertDetail(pinnedDetail, current.item)
assertScopedLink(
  pinnedDetail.html,
  fixed + "/items?q=25&runId=" + current.runId
)
assertScopedLink(pinnedDetail.html, home + "/builds?target=items&q=25")
const directory = await page(home + "/builds?target=items&q=25")
assert.ok(
  directory.html.includes('href="' + fixed + '/items?q=25"') ||
    directory.visible.includes("下一页")
)
assert.ok(directory.visible.includes("已发布 Build 目录"))
await redirect(
  "/items/25?product=wowf&build=" + build + "&runId=" + current.runId,
  fixedDetail,
  "runId=" + current.runId
)
await redirect(list + "?build=" + build + "&q=25", fixed + "/items", "q=25")
await redirect(
  fixed + "/items?build=" + build + "&q=25",
  fixed + "/items",
  "q=25"
)
await invalid(fixed + "/items?build=0.0.0.0")
await invalid(fixed + "/items?build=" + build + "&build=" + build)
await apiError(
  "/api/items/25?build=" + build + "&runId=" + wrongRun,
  409,
  "VERSION_CHANGED",
  "runId"
)
const missing = await page(home + "/0.0.0.0/items/25?runId=" + current.runId)
assert.equal(selected(missing.html), undefined)
assert.ok(missing.visible.includes("该 Build 尚未正式发布"))
await apiError(
  "/api/items/25?build=0.0.0.0&runId=" + current.runId,
  404,
  "BUILD_NOT_PUBLISHED",
  "build"
)
const short = build.split(".")[3]
const alias = await fetch(base + home + "/" + short + "/items/25?q=25", {
  redirect: "manual",
})
if (alias.status === 307) {
  const url = new URL(alias.headers.get("location"), base)
  assert.equal(url.pathname, fixedDetail)
  assert.equal(url.searchParams.get("q"), "25")
  assert.deepEqual(await api("/api/items/25?build=" + short), current)
} else {
  assert.equal(alias.status, 200)
  assert.ok((await alias.text()).includes("短 Build 编号不唯一"))
  await apiError(
    "/api/items/25?build=" + short,
    400,
    "INVALID_ARGUMENT",
    "build"
  )
}

const historyVersion = "1.60.1.71542"
const historyPath = "/api/items/25?build=" + historyVersion
const history = await fetch(base + historyPath)
if (history.status === 200) {
  const data = await history.json()
  assert.equal(data.version, historyVersion)
  metadata(data)
  const path = home + "/" + historyVersion
  assertDetail(
    await page(path + "/items/25?q=25&runId=" + data.runId),
    data.item
  )
  await redirect(home + "/71542/items/25?q=25", path + "/items/25", "q=25", 307)
  if (data.runId !== current.runId) {
    await apiError(
      historyPath + "&runId=" + current.runId,
      409,
      "VERSION_CHANGED",
      "runId"
    )
    await apiError(
      "/api/items/25?runId=" + data.runId,
      409,
      "VERSION_CHANGED",
      "runId"
    )
    assert.deepEqual(await api("/api/items/25"), current)
  }
  console.log("PASS actual historical Forever Build 71542")
} else {
  assert.equal(history.status, 404)
  assert.equal((await history.json()).error.code, "BUILD_NOT_PUBLISHED")
  console.log("PASS unavailable historical Build 71542 remains hidden")
}
