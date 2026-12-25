import assert from "node:assert/strict"
import { test } from "node:test"
import {
  basicDamageDps,
  copperValue,
  damageRangeText,
  delayValue,
  labelValue,
  qualityTextClass,
  rawNumber,
  splitCopper,
} from "./item-presentation.ts"

test("known quality names get readable domain colors; unknown IDs stay neutral", () => {
  assert.equal(qualityTextClass(1), "text-foreground")
  for (const id of [0, 2, 3, 4, 5, 6, 7, 8]) {
    const color = qualityTextClass(id)
    assert.match(color, /^text-/)
    assert.match(color, /dark:text-/)
  }
  for (const id of [null, -1, 9, 4294967295])
    assert.equal(qualityTextClass(id), "text-foreground")
})

test("copper denominations preserve raw amount, zero and unit boundaries", () => {
  assert.equal(splitCopper(null), null)
  assert.equal(splitCopper(-1), null)
  assert.deepEqual(splitCopper(0), { gold: 0, silver: 0, copper: 0 })
  assert.deepEqual(splitCopper(99), { gold: 0, silver: 0, copper: 99 })
  assert.deepEqual(splitCopper(100), { gold: 0, silver: 1, copper: 0 })
  assert.deepEqual(splitCopper(9999), { gold: 0, silver: 99, copper: 99 })
  assert.deepEqual(splitCopper(10000), { gold: 1, silver: 0, copper: 0 })
  assert.deepEqual(splitCopper(4294967295), {
    gold: 429496,
    silver: 72,
    copper: 95,
  })
  assert.equal(copperValue(0), "0 铜（原始 0 铜币）")
  assert.equal(copperValue(18), "18 铜（原始 18 铜币）")
  assert.equal(copperValue(10203), "1 金 2 银 3 铜（原始 10203 铜币）")
  assert.equal(copperValue(null), "未知")
  assert.equal(copperValue(-1), "-1（原始值，含义未确认）")
})

test("base DPS requires exactly one nonzero valid pair and positive known delay", () => {
  const zero = { min: 0, max: 0 }
  const valid = [{ min: 1, max: 3 }, zero, zero, zero, zero]
  assert.equal(basicDamageDps(valid, 2000), 1)
  assert.equal(
    basicDamageDps([zero, zero, { min: 3, max: 5 }, zero, zero], 2000),
    2
  )
  assert.equal(
    basicDamageDps([{ min: 0, max: 2 }, zero, zero, zero, zero], 1000),
    1
  )
  assert.equal(basicDamageDps(null, 1900), null)
  for (const delay of [null, 0, -1, 1.5, 65536])
    assert.equal(basicDamageDps(valid, delay), null)
  for (const ranges of [
    valid.slice(0, 4),
    [...valid, zero],
    [zero, zero, zero, zero, zero],
    [{ min: 3, max: 1 }, zero, zero, zero, zero],
    [{ min: -1, max: 2 }, zero, zero, zero, zero],
    [{ min: 1, max: 65536 }, zero, zero, zero, zero],
    [{ min: 1, max: 3 }, { min: 1, max: 1 }, zero, zero, zero],
    [{ min: 1, max: 3 }, { min: null, max: 0 }, zero, zero, zero],
  ])
    assert.equal(basicDamageDps(ranges, 1900), null)
})

test("unknown numbers and labels are distinct from raw zero and negative values", () => {
  assert.equal(rawNumber(null), "未知")
  assert.equal(rawNumber(0), "0")
  assert.equal(rawNumber(-1), "-1（原始值，含义未确认）")
  assert.equal(labelValue(null, 0), 0)
  assert.equal(labelValue(null, null), "未知")
  assert.equal(labelValue("普通", 1), "普通（ID 1）")
  assert.equal(delayValue(0), "0 秒（0 毫秒）")
  assert.equal(delayValue(1900), "1.9 秒（1900 毫秒）")
  assert.equal(delayValue(null), "未知")
  assert.equal(damageRangeText({ min: 0, max: 0 }), "0–0")
  assert.equal(damageRangeText({ min: null, max: 1 }), "未记录")
  assert.equal(damageRangeText({ min: 1, max: null }), "未记录")
  assert.equal(damageRangeText({ min: 1, max: 0 }), "无效原始区间")
  assert.equal(damageRangeText({ min: -1, max: 2 }), "无效原始区间")
  assert.equal(damageRangeText({ min: 1, max: 65536 }), "无效原始区间")
})
