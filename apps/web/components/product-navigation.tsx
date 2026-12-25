import Link from "next/link"
import { PRODUCTS, type Product } from "@workspace/database/products"
import { buttonVariants } from "@workspace/ui/components/button"
import type { PublishedRelease } from "@/lib/game-data"
import { productHref } from "@/lib/product-query"

export function ProductNavigation({
  releases,
  product,
  path,
  query,
}: {
  releases: PublishedRelease[]
  product?: Product
  path: "/" | "/items"
  query?: string
}) {
  if (!releases.length) return null
  return (
    <nav
      aria-label="游戏版本"
      className="flex flex-wrap items-center justify-center gap-2 text-sm"
    >
      {releases.map((release) => {
        const active = release.product === product
        return (
          <Link
            key={release.product}
            href={productHref(path, release.product, query)}
            aria-current={active ? "page" : undefined}
            className={buttonVariants({
              variant: active ? "secondary" : "outline",
              size: "sm",
            })}
            prefetch={false}
          >
            {PRODUCTS[release.product]} · {release.version}
          </Link>
        )
      })}
    </nav>
  )
}
