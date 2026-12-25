import Link from "next/link"
import type { Product } from "@workspace/database/products"
import { buttonVariants } from "@workspace/ui/components/button"
import { Badge } from "@workspace/ui/components/badge"
import { buildDirectoryHref, productHref } from "@/lib/product-query"

export function BuildNavigation({
  product,
  build,
  path,
  query,
}: {
  product: Product
  build?: string
  path: "/" | "/items"
  query?: string
}) {
  return (
    <nav
      aria-label="Build 版本切换"
      className="flex flex-wrap items-center gap-2 text-sm"
    >
      <Badge variant="outline" className="h-auto break-all whitespace-normal">
        {build ? "固定 Build " + build : "当前发布"}
      </Badge>
      {build && (
        <Link
          href={productHref(path, product, query)}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          返回当前发布
        </Link>
      )}
      <Link
        href={buildDirectoryHref(product, path, query)}
        className={buttonVariants({ variant: "outline", size: "sm" })}
      >
        已发布 Build 目录
      </Link>
    </nav>
  )
}
