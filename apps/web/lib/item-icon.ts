const MAX_BYTES = 128 * 1024
const MAX_SIZE = 256
const HEADER_SIZE = 1172
const MAX_UINT32 = 0xffffffff

export function itemIconUrl(version: string, fileDataId: number | null) {
  if (
    typeof version !== "string" ||
    version.length > 64 ||
    !/^\d+\.\d+\.\d+\.\d+$/.test(version) ||
    fileDataId === null ||
    !Number.isInteger(fileDataId) ||
    fileDataId < 1 ||
    fileDataId > MAX_UINT32
  )
    return null

  return `https://wago.tools/api/casc/${fileDataId}?version=${version}`
}

function rgb565(value: number) {
  const r = (value >> 11) & 31
  const g = (value >> 5) & 63
  const b = value & 31
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2), 255]
}

// Decode just the top-level BLP2 BC1/DXT1 image. Other encodings are not guessed.
// BC1 color/alpha rules: Khronos Data Format Specification, chapter 18.
export function decodeItemIcon(data: Uint8Array) {
  if (
    data.byteLength < HEADER_SIZE ||
    data.byteLength > MAX_BYTES ||
    data[0] !== 66 ||
    data[1] !== 76 ||
    data[2] !== 80 ||
    data[3] !== 50
  )
    throw new Error("Invalid BLP2 icon")

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const alpha = data[9]
  if (
    view.getUint32(4, true) !== 1 ||
    data[8] !== 2 ||
    (alpha !== 0 && alpha !== 1) ||
    data[10] !== 0
  )
    throw new Error("Unsupported BLP2 icon encoding")

  const width = view.getUint32(12, true)
  const height = view.getUint32(16, true)
  if (width < 1 || height < 1 || width > MAX_SIZE || height > MAX_SIZE)
    throw new Error("Invalid icon dimensions")

  const offset = view.getUint32(20, true)
  const length = view.getUint32(84, true)
  if (
    offset < HEADER_SIZE ||
    length !== Math.ceil(width / 4) * Math.ceil(height / 4) * 8 ||
    offset + length > data.byteLength
  )
    throw new Error("Invalid BLP2 mip bounds")

  const rgba = new Uint8ClampedArray(width * height * 4)
  let block = offset
  for (let y = 0; y < height; y += 4) {
    for (let x = 0; x < width; x += 4) {
      const c0 = view.getUint16(block, true)
      const c1 = view.getUint16(block + 2, true)
      const codes = view.getUint32(block + 4, true)
      block += 8

      const a = rgb565(c0)
      const b = rgb565(c1)
      const colors = [
        a,
        b,
        c0 > c1
          ? a.map((v, i) => Math.floor((2 * v + b[i]!) / 3))
          : a.map((v, i) => Math.floor((v + b[i]!) / 2)),
        c0 > c1
          ? b.map((v, i) => Math.floor((2 * v + a[i]!) / 3))
          : [0, 0, 0, alpha === 1 ? 0 : 255],
      ]

      for (let dy = 0; dy < 4 && y + dy < height; dy++) {
        for (let dx = 0; dx < 4 && x + dx < width; dx++) {
          const code = (codes >>> ((dy * 4 + dx) * 2)) & 3
          rgba.set(colors[code]!, ((y + dy) * width + x + dx) * 4)
        }
      }
    }
  }
  return { width, height, rgba }
}

// Browser-only caller. No proxy, credentials, referrer, retries, or custom
// cache. The upstream private cache directive remains under browser control.
export async function loadItemIcon(
  version: string,
  fileDataId: number | null,
  signal: AbortSignal
) {
  const url = itemIconUrl(version, fileDataId)
  if (!url) throw new Error("Invalid item icon reference")
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(8000)])
  requestSignal.throwIfAborted()
  const response = await fetch(url, {
    mode: "cors",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    signal: requestSignal,
  })
  const contentType = response.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
  const contentLength = response.headers.get("content-length")
  if (
    response.status !== 200 ||
    contentType !== "application/octet-stream" ||
    !response.body ||
    (contentLength !== null &&
      (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_BYTES))
  ) {
    await response.body?.cancel().catch(() => {})
    throw new Error("Icon source unavailable")
  }

  const reader = response.body.getReader()
  const bytes = new Uint8Array(MAX_BYTES)
  let length = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      requestSignal.throwIfAborted()
      if (done) break
      if (length + value.byteLength > MAX_BYTES)
        throw new Error("Icon exceeds size limit")
      bytes.set(value, length)
      length += value.byteLength
    }
    return decodeItemIcon(bytes.subarray(0, length))
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
}
