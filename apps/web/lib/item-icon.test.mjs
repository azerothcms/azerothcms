import assert from "node:assert/strict"
import { test } from "node:test"
import { decodeItemIcon, itemIconUrl, loadItemIcon } from "./item-icon.ts"

function blp({
  width = 4,
  height = 4,
  alpha = 1,
  color0 = 0xf800,
  color1 = 0x001f,
  bits = 0xe4e4e4e4,
} = {}) {
  const length = Math.ceil(width / 4) * Math.ceil(height / 4) * 8
  const bytes = new Uint8Array(1172 + length)
  const header = new DataView(bytes.buffer)
  bytes.set([66, 76, 80, 50], 0)
  header.setUint32(4, 1, true)
  bytes.set([2, alpha, 0, 17], 8)
  header.setUint32(12, width, true)
  header.setUint32(16, height, true)
  header.setUint32(20, 1172, true)
  header.setUint32(84, length, true)
  for (let offset = 1172; offset < bytes.length; offset += 8) {
    header.setUint16(offset, color0, true)
    header.setUint16(offset + 2, color1, true)
    header.setUint32(offset + 4, bits, true)
  }
  return bytes
}

test("exact build and positive uint32 FDID are the only accepted references", () => {
  assert.equal(
    itemIconUrl("3.80.2.71312", 135145),
    "https://wago.tools/api/casc/135145?version=3.80.2.71312"
  )
  for (const version of [
    "",
    "71312",
    "https://elsewhere/",
    "1.2.3.4&product=wow",
    "1.2.3.4\n",
    "9".repeat(65) + ".2.3.4",
  ]) {
    assert.equal(itemIconUrl(version, 135145), null)
  }
  for (const id of [null, 0, -1, 1.25, 2 ** 32, Infinity, NaN, "135145"]) {
    assert.equal(itemIconUrl("3.80.2.71312", id), null)
  }
})

test("BC1 four-color interpolation and index layout", () => {
  const { width, height, rgba } = decodeItemIcon(blp())
  assert.equal(width, 4)
  assert.equal(height, 4)
  const row = [255, 0, 0, 255, 0, 0, 255, 255, 170, 0, 85, 255, 85, 0, 170, 255]
  assert.deepEqual([...rgba], [...row, ...row, ...row, ...row])
})

test("BC1 one-bit alpha versus opaque black, clipped non-multiple dimensions", () => {
  const base = {
    width: 3,
    height: 2,
    color0: 0x001f,
    color1: 0xf800,
    bits: 0xf9f9f9f9,
  }
  for (const alpha of [0, 1]) {
    const result = decodeItemIcon(blp({ ...base, alpha }))
    const row = [255, 0, 0, 255, 127, 0, 127, 255, 0, 0, 0, alpha ? 0 : 255]
    assert.deepEqual([...result.rgba], [...row, ...row])
  }
  const green = decodeItemIcon(
    blp({ width: 5, height: 5, color0: 0x07e0, color1: 0, bits: 0 })
  )
  assert.equal(green.rgba.length, 5 * 5 * 4)
  for (let i = 0; i < green.rgba.length; i += 4)
    assert.deepEqual([...green.rgba.subarray(i, i + 4)], [0, 255, 0, 255])
})

test("decoder rejects wrong formats, unsafe dimensions and invalid mip bounds", () => {
  for (const modify of [
    (b) => (b[0] = 0),
    (b, v) => v.setUint32(4, 0, true),
    (b) => (b[8] = 1),
    (b) => (b[9] = 8),
    (b) => (b[10] = 7),
    (b, v) => v.setUint32(12, 0, true),
    (b, v) => v.setUint32(16, 257, true),
    (b, v) => v.setUint32(20, 1, true),
    (b, v) => v.setUint32(20, 0xffffffff, true),
    (b, v) => v.setUint32(84, 7, true),
  ]) {
    const b = blp()
    modify(b, new DataView(b.buffer))
    assert.throws(() => decodeItemIcon(b))
  }
  assert.throws(() => decodeItemIcon(blp().subarray(0, 1179)))
  assert.throws(() => decodeItemIcon(new Uint8Array(128 * 1024 + 1)))
  const sliced = new Uint8Array(1200)
  sliced.set(blp(), 12)
  assert.equal(decodeItemIcon(sliced.subarray(12, 1192)).width, 4)
})

test("fetch pins URL, omits identity, aborts and never retries", async (t) => {
  const controller = new AbortController()
  let calls = 0
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls++
    assert.equal(url, "https://wago.tools/api/casc/25?version=2.5.6.71321")
    assert.equal(options.credentials, "omit")
    assert.equal(options.referrerPolicy, "no-referrer")
    assert.equal(options.redirect, "error")
    assert.equal(options.mode, "cors")
    assert.equal(options.signal.aborted, false)
    return new Response(blp(), {
      headers: { "content-type": "application/octet-stream" },
    })
  })
  assert.equal(
    (await loadItemIcon("2.5.6.71321", 25, controller.signal)).width,
    4
  )
  assert.equal(calls, 1)
  controller.abort()
  await assert.rejects(loadItemIcon("2.5.6.71321", 25, controller.signal))
  await assert.rejects(
    loadItemIcon("invalid", 25, new AbortController().signal)
  )
  assert.equal(calls, 1)
})

test("fetch rejects non-200, wrong type, oversized header/body, and truncated BLP", async (t) => {
  let cancelled = 0
  let calls = 0
  const oversize = new ReadableStream({
    pull(controller) {
      controller.enqueue(new Uint8Array(128 * 1024 + 1))
    },
    cancel() {
      cancelled++
    },
  })
  const responses = [
    new Response("error", { status: 429 }),
    new Response(blp(), { headers: { "content-type": "text/html" } }),
    new Response(blp(), {
      headers: {
        "content-type": "application/octet-stream",
        "content-length": "131073",
      },
    }),
    new Response(oversize, {
      headers: { "content-type": "application/octet-stream" },
    }),
    new Response(blp().subarray(0, 1179), {
      headers: { "content-type": "application/octet-stream" },
    }),
  ]
  t.mock.method(globalThis, "fetch", async () => responses[calls++])
  for (let i = 0; i < responses.length; i++)
    await assert.rejects(
      loadItemIcon("2.5.6.71321", 25, new AbortController().signal)
    )
  assert.equal(calls, responses.length)
  assert.equal(cancelled, 1)
})

test("aborts a pending response stream after navigation", async (t) => {
  const controller = new AbortController()
  let calls = 0
  t.mock.method(globalThis, "fetch", async (_url, { signal }) => {
    calls++
    return new Response(
      new ReadableStream({
        start(stream) {
          signal.addEventListener("abort", () => stream.error(signal.reason), {
            once: true,
          })
          controller.abort()
        },
      }),
      { headers: { "content-type": "application/octet-stream" } }
    )
  })
  await assert.rejects(loadItemIcon("2.5.6.71321", 25, controller.signal))
  assert.equal(calls, 1)
})

test("request uses the fixed timeout and does not retry network failure", async (t) => {
  const timeout = new AbortController()
  let calls = 0
  t.mock.method(AbortSignal, "timeout", (ms) => {
    assert.equal(ms, 8000)
    return timeout.signal
  })
  t.mock.method(globalThis, "fetch", async (_url, { signal }) => {
    calls++
    timeout.abort()
    signal.throwIfAborted()
  })
  await assert.rejects(
    loadItemIcon("2.5.6.71321", 25, new AbortController().signal)
  )
  assert.equal(calls, 1)
})
