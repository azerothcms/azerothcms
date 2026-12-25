import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"

const envFile = fileURLToPath(
  new URL("../../../apps/web/.env.local", import.meta.url)
)
if (!process.env.DATABASE_URL && existsSync(envFile))
  process.loadEnvFile(envFile)
