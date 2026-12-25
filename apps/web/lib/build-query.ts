// A version identity is always the complete four-part Wago build string.
export function isFullBuild(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 64 &&
    /^\d+\.\d+\.\d+\.\d+$/.test(value)
  )
}

export function isShortBuild(value: unknown): value is string {
  return (
    typeof value === "string" && value.length <= 64 && /^[1-9]\d*$/.test(value)
  )
}

export function parseBuild(value: unknown) {
  if (value === undefined) return { valid: true as const, build: undefined }
  return isFullBuild(value) || isShortBuild(value)
    ? { valid: true as const, build: value }
    : { valid: false as const }
}

export function resolveBuild<T extends { version: string }>(
  build: string,
  rows: readonly T[]
) {
  const matches = rows.filter(
    (row) =>
      isFullBuild(row.version) &&
      (isFullBuild(build)
        ? row.version === build
        : isShortBuild(build) && row.version.split(".")[3] === build)
  )
  if (matches.length === 1)
    return { status: "ready" as const, release: matches[0]! }
  return {
    status:
      matches.length > 1 ? ("ambiguous" as const) : ("not-published" as const),
  }
}

export function compareBuilds(a: string, b: string) {
  const x = a.split(".").map(BigInt),
    y = b.split(".").map(BigInt)
  for (let i = 0; i < 4; i++) {
    if (x[i]! > y[i]!) return 1
    if (x[i]! < y[i]!) return -1
  }
  return a.localeCompare(b)
}
