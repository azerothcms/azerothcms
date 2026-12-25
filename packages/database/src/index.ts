import { readFileSync } from "node:fs"
import { drizzle } from "drizzle-orm/mysql2"
import { createPool } from "mysql2/promise"

export function openDatabase(url = process.env.DATABASE_URL) {
  if (!url) throw new Error("Missing DATABASE_URL")
  const target = new URL(url)
  if (
    target.protocol !== "mysql:" ||
    !target.hostname ||
    !target.username ||
    !/^\/[A-Za-z0-9_]+$/.test(target.pathname) ||
    target.search ||
    target.hash
  ) {
    throw new Error("Expected mysql://user:password@host:port/database")
  }
  // Full caching_sha2_password authentication must use a trusted server key.
  // Do not enable unverified public-key retrieval.
  const publicKeyFile = process.env.DATABASE_SERVER_PUBLIC_KEY_FILE
  const serverPublicKey = publicKeyFile
    ? readFileSync(publicKeyFile, "utf8")
    : undefined
  const pool = createPool({
    host: target.hostname,
    port: Number(target.port || 3306),
    user: decodeURIComponent(target.username),
    password: decodeURIComponent(target.password),
    database: target.pathname.slice(1),
    serverPublicKey,
    charset: "utf8mb4",
    timezone: "Z",
    connectionLimit: 5,
    queueLimit: 50,
    connectTimeout: 5000,
  })
  pool.on("connection", (connection) =>
    connection.query("SET time_zone = '+00:00'")
  )
  return { db: drizzle(pool), pool }
}
export {
  findPublishedBuild,
  findPublishedItem,
  findPublishedRelease,
  findReleaseItem,
  listPublishedBuilds,
  listPublishedReleases,
  listReleaseItemLabelOptions,
  searchReleaseItems,
  type ItemDetails,
  type ItemListOptions,
} from "./items.ts"
export type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from "mysql2/promise"
