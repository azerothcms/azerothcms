import assert from "node:assert/strict"
import process from "node:process"

const base = process.argv[2] ?? "http://127.0.0.1:3100"
const cases = [
  ["/", ["AzerothCMS"]],
  ["/items?q=25", ["破损的短剑", "ID 25"]],
  ["/items?q=" + encodeURIComponent("破损的短剑"), ["破损的短剑", "ID 25"]],
  [
    "/items?q=" + encodeURIComponent("不存在的物品azcmsvalidation"),
    ["没有找到匹配的物品"],
  ],
  ["/items?q=4294967296", ["搜索参数无效"]],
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

for (const product of ["wow", "wow_classic", "wow_classic_era", "wowf"]) {
  const home = await page("/?product=" + product)
  const results = await page("/items?product=" + product + "&q=25")
  const marker = selectedProduct(home.html)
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

const health = await fetch(new URL("/api/health", base))
assert.equal(health.status, 200)
assert.match(health.headers.get("cache-control") ?? "", /no-store/i)
assert.deepEqual(await health.json(), { status: "ok" })
console.log("PASS /api/health")
