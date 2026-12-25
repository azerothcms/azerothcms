import test from "node:test"
import assert from "node:assert/strict"
import { tick, summarize, outcome } from "./history-worker.mjs"
test("low or unknown capacity, backoff, and one bounded call", async () => {
  let calls = 0
  const probe = async () => ({ available: 12 * 1024 ** 3 })
  const execute = () => {
    calls++
    return {
      status: 5,
      stdout:
        '{"product":"wowf","status":"rate-limited","retryAfterSeconds":1900}',
    }
  }
  for (const cap of [undefined, 11 * 1024 ** 3])
    assert.equal(
      (await tick(null, 0, async () => ({ available: cap }), execute)).status,
      "capacity-paused"
    )
  assert.equal(calls, 0)
  const result = await tick(null, 0, probe, execute)
  assert.equal(result.until - result.at, 1900)
  assert.equal(await tick(result, result.until - 1, probe, execute), null)
  assert.equal(calls, 1)
  for (const code of [3, 4]) assert.equal(outcome(code, []).status, "retry")
  assert.equal(outcome(1, []).status, "error")
})
test("only structured numeric metrics are emitted", () => {
  const records = summarize(
    'internal details\n{"product":"wowf","status":"published","version":"1.2.3.4","error":"hidden","deltaIndexBytes":-1,"before":{"available":12,"host":"hidden"}}'
  )
  assert.deepEqual(records, [
    {
      version: "1.2.3.4",
      status: "published",
      deltaIndexBytes: -1,
      before: { available: 12 },
    },
  ])
})

test("record a zero-download advance without leaking untrusted strings", () => {
  const row = {
    product: "wowf",
    status: "skipped",
    version: "1.60.2.72000",
    runId: 15,
    bytes: 0,
    previousRunId: 12,
    previousVersion: "1.60.1.71619",
    activeRunId: 15,
    activeVersion: "1.60.2.72000",
    defaultAdvanced: true,
  }
  const { product, ...expected } = row
  assert.deepEqual(summarize(JSON.stringify(row)), [expected])
  const [bad] = summarize(
    JSON.stringify({
      ...row,
      previousVersion: "secret",
      activeVersion: "1.2.3",
      defaultAdvanced: "true",
    })
  )
  assert.equal(bad.previousVersion, undefined)
  assert.equal(bad.activeVersion, undefined)
  assert.equal(bad.defaultAdvanced, undefined)
})
