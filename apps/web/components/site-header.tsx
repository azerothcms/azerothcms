"use client"

import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { BookOpen } from "lucide-react"
import { DEFAULT_PRODUCT, type Product } from "@workspace/database/products"
import { buttonVariants } from "@workspace/ui/components/button"
import { ThemeToggle } from "@/components/theme-toggle"
import { parseProduct, productHref } from "@/lib/product-query"

export function SiteHeader() {
  const params = useSearchParams()
  const raw = params.getAll("product")
  const input = parseProduct(raw.length > 1 ? raw : raw[0])
  return <HeaderLinks product={input.valid ? input.product : DEFAULT_PRODUCT} />
}

export function HeaderLinks({
  product = DEFAULT_PRODUCT,
}: {
  product?: Product
}) {
  return (
    <header className="sticky top-0 z-10 border-b bg-background">
      <div className="mx-auto flex min-h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link
          href={productHref("/", product)}
          className="flex shrink-0 items-center gap-2 font-semibold tracking-tight"
        >
          <BookOpen className="size-5 text-primary" aria-hidden />
          <span>AzerothCMS</span>
        </Link>
        <nav aria-label="主导航" className="flex items-center gap-1">
          <Link
            href={productHref("/", product)}
            className={buttonVariants({ variant: "ghost" })}
          >
            首页
          </Link>
          <Link
            href={productHref("/items", product)}
            className={buttonVariants({ variant: "ghost" })}
          >
            物品
          </Link>
          <ThemeToggle />
        </nav>
      </div>
    </header>
  )
}
