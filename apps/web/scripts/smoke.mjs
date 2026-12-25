import assert from "node:assert/strict"
import process from "node:process"

const base = process.argv[2] ?? "http://127.0.0.1:3100"
const cases = [
  ["/", ["12.1.7.71586", "176,750", "AzerothCMS"]],
  ["/items?q=25", ["破损的短剑", "ID 25"]],
  ["/items?q=" + encodeURIComponent("破损的短剑"), ["破损的短剑", "ID 25"]],
  ["/items?q=" + encodeURIComponent("不存在的物品azcmsvalidation"), ["没有找到匹配的物品"]],
  ["/items?q=4294967296", ["搜索参数无效"]],
]
for (const [path, markers] of cases) {
  const response = await fetch(new URL(path, base))
  const html = await response.text()
  const visible = html
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
  assert.equal(response.status, 200, path)
  for (const marker of markers) assert.ok(visible.includes(marker), path + ": " + marker)
  console.log("PASS", path)
}
