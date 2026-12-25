export function parseSearchQuery(value: string | string[] | undefined) {
  if (Array.isArray(value))
    return { valid: false as const, reason: "请输入一个搜索词。" }
  const query = (value ?? "").trim()
  if (Array.from(query).length > 80)
    return { valid: false as const, reason: "搜索词最多 80 个字符。" }
  if (/^\d+$/.test(query)) {
    const id = Number(query)
    if (!Number.isSafeInteger(id) || id < 1 || id > 0xffffffff) {
      return { valid: false as const, reason: "物品 ID 超出有效范围。" }
    }
  }
  return { valid: true as const, query }
}
