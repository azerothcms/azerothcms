// Game quality colors use readable light/dark shades of the established 0–8 hues.
const qualityColors: Partial<Record<number, string>> = {
  0: "text-neutral-600 dark:text-neutral-400",
  1: "text-foreground",
  2: "text-green-700 dark:text-green-400",
  3: "text-blue-700 dark:text-blue-400",
  4: "text-purple-700 dark:text-purple-400",
  5: "text-orange-700 dark:text-orange-400",
  6: "text-amber-700 dark:text-amber-300",
  7: "text-yellow-700 dark:text-yellow-300",
  8: "text-cyan-700 dark:text-cyan-300",
}

export function qualityTextClass(qualityId: number | null) {
  return qualityId === null
    ? "text-foreground"
    : (qualityColors[qualityId] ?? "text-foreground")
}

export function labelValue(name: string | null, id: number | null) {
  return name !== null && id !== null
    ? `${name}（ID ${id}）`
    : (name ?? id ?? "未知")
}

export function rawNumber(value: number | null) {
  if (value === null) return "未知"
  return value < 0 ? `${value}（原始值，含义未确认）` : String(value)
}

export function splitCopper(value: number | null) {
  if (value === null || !Number.isSafeInteger(value) || value < 0) return null
  return {
    gold: Math.floor(value / 10000),
    silver: Math.floor(value / 100) % 100,
    copper: value % 100,
  }
}

export function copperValue(value: number | null) {
  const coins = splitCopper(value)
  if (coins === null) return rawNumber(value)
  const parts = [
    coins.gold ? `${coins.gold} 金` : "",
    coins.silver ? `${coins.silver} 银` : "",
    coins.copper || (!coins.gold && !coins.silver) ? `${coins.copper} 铜` : "",
  ].filter(Boolean)
  return `${parts.join(" ")}（原始 ${value} 铜币）`
}

export function delayValue(value: number | null) {
  if (value === null || value < 0) return rawNumber(value)
  return `${value / 1000} 秒（${value} 毫秒）`
}

type DamageRange = { min: number | null; max: number | null }

function validDamagePair(
  range: DamageRange
): range is { min: number; max: number } {
  return (
    range.min !== null &&
    range.max !== null &&
    Number.isSafeInteger(range.min) &&
    Number.isSafeInteger(range.max) &&
    range.min >= 0 &&
    range.max >= range.min &&
    range.max <= 0xffff
  )
}

// All five pairs must be known, ordered source values. Ambiguous, partial,
// multiple nonzero channels and non-positive delay never produce a DPS guess.
export function basicDamageDps(
  ranges: readonly DamageRange[] | null,
  delayMs: number | null
) {
  if (
    !ranges ||
    ranges.length !== 5 ||
    delayMs === null ||
    !Number.isSafeInteger(delayMs) ||
    delayMs <= 0 ||
    delayMs > 0xffff
  )
    return null

  let active: { min: number; max: number } | undefined
  for (const range of ranges) {
    if (!validDamagePair(range)) return null
    const { min, max } = range
    if (min === 0 && max === 0) continue
    if (active) return null
    active = { min, max }
  }
  return active ? (active.min + active.max) / 2 / (delayMs / 1000) : null
}

export function damageRangeText(range: DamageRange) {
  if (range.min === null || range.max === null) return "未记录"
  if (!validDamagePair(range)) return "无效原始区间"
  return `${range.min}–${range.max}`
}
