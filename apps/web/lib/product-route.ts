import "server-only"
import { notFound, permanentRedirect, redirect } from "next/navigation"
import { parseBuild, isFullBuild } from "./build-query"
import { getBuild } from "./game-data"
import {
  canonicalProductHref,
  parseCanonicalProductQuery,
  parseProduct,
  productFromSlug,
  type PageSearchParams,
  type ProductRoutePath,
} from "./product-query"

export function redirectLegacyProduct(
  path: ProductRoutePath,
  params: PageSearchParams
) {
  const input = parseProduct(params.product)
  const build = parseBuild(params.build)
  if (input.valid && build.valid)
    permanentRedirect(
      canonicalProductHref(path, input.product, params, build.build)
    )
}

/** Resolve path/query identity, never use a guessed runId or fall back to current. */
export async function resolveCatalogRoute(
  slug: string,
  path: ProductRoutePath,
  params: PageSearchParams,
  rawBuild?: string
) {
  const product = productFromSlug(slug)
  if (!product) notFound()
  const query = parseCanonicalProductQuery(product, params.product)
  const build = parseBuild(params.build)
  const routeBuild = parseBuild(rawBuild)
  if (!query.valid || !build.valid || !routeBuild.valid) return undefined
  if (
    rawBuild !== undefined &&
    build.build !== undefined &&
    build.build !== rawBuild
  )
    return undefined
  if (rawBuild === undefined && build.build !== undefined)
    permanentRedirect(canonicalProductHref(path, product, params, build.build))
  if (rawBuild !== undefined && !isFullBuild(rawBuild)) {
    const selected = await getBuild(product, rawBuild)
    if (selected.status === "ready")
      redirect(
        canonicalProductHref(path, product, params, selected.release.version)
      )
    if (selected.status === "not-published") notFound()
    return {
      error:
        selected.status === "ambiguous"
          ? ("ambiguous" as const)
          : ("unavailable" as const),
    }
  }
  if (query.redirect || params.build !== undefined)
    permanentRedirect(canonicalProductHref(path, product, params, rawBuild))
  return { product, build: rawBuild }
}
