import { createReadStream, createWriteStream } from "node:fs"
import { mkdtemp, rm, rmdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pipeline } from "node:stream/promises"
import { setTimeout as wait } from "node:timers/promises"
import {
  DEFAULT_LOCALE,
  DEFAULT_PRODUCT,
  isProduct,
  type Product,
} from "@workspace/database/products"

const origin = "https://wago.tools"
export type ItemTable = "Item" | "ItemSparse"
export type LabelTable = "ItemClass" | "ItemSubClass" | "GlobalStrings"
export type Table = ItemTable | LabelTable

export function versionOf(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^\d+\.\d+\.\d+\.\d+$/.test(value) ||
    value.length > 64
  )
    throw new Error("Invalid Wago build")
  return value
}

export class WagoRateLimit extends Error {
  readonly retryAfterSeconds: number
  constructor(retryAfterSeconds: number) {
    super("Wago HTTP 429; retry after " + retryAfterSeconds + " seconds")
    this.retryAfterSeconds = retryAfterSeconds
  }
}

async function request<T>(
  path: string,
  consume: (response: Response) => Promise<T>
) {
  for (let attempt = 0; ; attempt++) {
    let delay = 1000 * 2 ** attempt
    try {
      const response = await fetch(origin + path, {
        signal: AbortSignal.timeout(
          path.startsWith("/db2/") ? 900_000 : 30_000
        ),
      })
      if (response.status === 200) return await consume(response)
      await response.body?.cancel()
      if (response.status === 429 || response.status >= 500) {
        const retry = response.headers.get("retry-after")
        if (retry)
          delay = Math.max(
            delay,
            /^\d+$/.test(retry)
              ? Number(retry) * 1000
              : Date.parse(retry) - Date.now()
          )
        if (attempt < 2 && delay <= 60_000) {
          await wait(delay)
          continue
        }
      }
      if (response.status === 429)
        throw new WagoRateLimit(
          Math.max(900, Number.isFinite(delay) ? Math.ceil(delay / 1000) : 900)
        )
      throw new Error(`Wago HTTP ${response.status}: ${path}`)
    } catch (error) {
      if (
        attempt >= 2 ||
        !(
          error instanceof TypeError ||
          (error instanceof Error &&
            ["AbortError", "TimeoutError"].includes(error.name))
        )
      )
        throw error
      await wait(delay)
    }
  }
}

export function compareBuilds(leftVersion: string, rightVersion: string) {
  const left = versionOf(leftVersion).split(".").map(BigInt)
  const right = versionOf(rightVersion).split(".").map(BigInt)
  for (let i = 0; i < 4; i++) {
    if (left[i]! < right[i]!) return -1
    if (left[i]! > right[i]!) return 1
  }
  return 0
}

export async function listBuilds(product: Product = DEFAULT_PRODUCT) {
  if (!isProduct(product)) throw new Error("Invalid Wago product")
  return request("/api/builds", async (response) => {
    const records = (await response.json())?.[product]
    if (!Array.isArray(records) || !records.length)
      throw new Error("Missing Wago product builds")
    const versions = new Map<string, { version: string; isBgdl: boolean }>()
    for (const row of records) {
      if (row?.product !== product || typeof row.is_bgdl !== "boolean")
        throw new Error("Invalid Wago build metadata")
      const version = versionOf(row.version)
      const prior = versions.get(version)
      if (prior && prior.isBgdl !== row.is_bgdl)
        throw new Error("Conflicting Wago build metadata")
      versions.set(version, { version, isBgdl: row.is_bgdl })
    }
    return [...versions.values()].sort((a, b) =>
      compareBuilds(b.version, a.version)
    )
  })
}

export async function latest(
  product: Product = DEFAULT_PRODUCT,
  catalog?: Awaited<ReturnType<typeof listBuilds>>
) {
  if (!isProduct(product)) throw new Error("Invalid Wago product")
  const version = await request(
    `/api/builds/${product}/latest`,
    async (response) => {
      const build = await response.json()
      if (build?.product !== product) throw new Error("Unexpected Wago product")
      return versionOf(build.version)
    }
  )
  // The latest endpoint must agree with the product-keyed build catalog too.
  if (catalog) {
    if (!catalog.some((row) => row.version === version))
      throw new Error(
        "Wago latest build does not belong to the product catalog"
      )
    return version
  }
  return validateBuild(version, product)
}

// Wago publishes historical versions in a product-keyed catalog. Never infer
// the product from the version prefix or trust an unverified explicit build.
export async function validateBuild(
  version: string,
  product: Product = DEFAULT_PRODUCT
) {
  versionOf(version)
  if (!isProduct(product)) throw new Error("Invalid Wago product")
  return request("/api/builds", async (response) => {
    const builds = (await response.json())?.[product]
    if (
      !Array.isArray(builds) ||
      !builds.some(
        (build) => build?.product === product && build.version === version
      )
    )
      throw new Error(`Wago build ${version} does not belong to ${product}`)
    return version
  })
}

// For detail refresh, stream straight into the transactional parser. Only HTTP
// status/network failures before a response body may be retried; an interrupted
// body must fail the refresh rather than append a retried partial stream.
export async function* streamDownload(table: Table, version: string) {
  const route = `/db2/${table}/csv?build=${versionOf(version)}&locale=${DEFAULT_LOCALE}`
  console.log("Streaming", origin + route)
  const body = await request(route, async (response) => {
    if (
      !response.body ||
      !response.headers.get("content-type")?.startsWith("text/csv")
    ) {
      await response.body?.cancel()
      throw new Error("Expected Wago CSV")
    }
    return response.body
  })
  const reader = body.getReader()
  try {
    let bytes = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.length
      if (bytes > 512 * 1024 * 1024)
        throw new Error("CSV exceeds 512 MiB limit")
      yield value
    }
  } finally {
    await reader.cancel()
  }
}

export async function* download(table: Table, version: string) {
  const dir = await mkdtemp(join(tmpdir(), "azerothcms-"))
  const path = join(dir, table + ".csv")
  const route = `/db2/${table}/csv?build=${versionOf(version)}&locale=${DEFAULT_LOCALE}`
  try {
    console.log("Downloading", origin + route)
    await request(route, async (response) => {
      if (
        !response.body ||
        !response.headers.get("content-type")?.startsWith("text/csv")
      )
        throw new Error("Expected Wago CSV")
      const reader = response.body.getReader()
      await pipeline(async function* () {
        try {
          let bytes = 0
          while (true) {
            const { done, value: chunk } = await reader.read()
            if (done) break
            bytes += chunk.length
            if (bytes > 512 * 1024 * 1024)
              throw new Error("CSV exceeds 512 MiB limit")
            yield chunk
          }
        } finally {
          await reader.cancel()
        }
      }, createWriteStream(path))
    })
    yield* createReadStream(path)
  } finally {
    await rm(path, { force: true })
    await rmdir(dir)
  }
}
