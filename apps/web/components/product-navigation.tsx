import Link from "next/link"
import { PRODUCTS, type Product } from "@workspace/database/products"
import { buttonVariants } from "@workspace/ui/components/button"
import { cn } from "@workspace/ui/lib/utils"
import type { PublishedRelease } from "@/lib/game-data"
import { productHref } from "@/lib/product-query"

export function ProductNavigation({
  releases,
  catalogStatus,
  product,
  path,
  query,
}: {
  releases: PublishedRelease[]
  catalogStatus: "ready" | "unavailable"
  product?: Product
  path: "/" | "/items"
  query?: string
}) {
  return (
    <nav
      aria-label="游戏版本"
      className={cn(
        "flex w-full min-w-0 flex-wrap items-center gap-2 text-sm",
        path === "/" ? "justify-center" : "justify-start"
      )}
    >
      {(Object.keys(PRODUCTS) as Product[]).map((code) => {
        const release = releases.find((row) => row.product === code)
        const active = code === product
        const state = release
          ? "published"
          : catalogStatus === "ready"
            ? "not-ready"
            : "unavailable"
        return (
          <Link
            key={code}
            href={productHref(path, code, query)}
            aria-current={active ? "page" : undefined}
            data-product-option={code}
            data-release-state={state}
            className={cn(
              buttonVariants({
                variant: active ? "secondary" : "outline",
                size: "sm",
              }),
              "h-auto min-h-7 max-w-full text-center whitespace-normal"
            )}
            prefetch={false}
          >
            <span className="min-w-0 break-words">
              {PRODUCTS[code]} ·{" "}
              {release?.version ??
                (state === "not-ready" ? "准备中" : "暂不可用")}
            </span>
          </Link>
        )
      })}
    </nav>
  )
}
