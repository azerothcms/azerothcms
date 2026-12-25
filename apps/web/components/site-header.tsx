import Link from "next/link"
import { BookOpen } from "lucide-react"
import { buttonVariants } from "@workspace/ui/components/button"
import { ThemeToggle } from "@/components/theme-toggle"

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-10 border-b bg-background">
      <div className="mx-auto flex min-h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2 font-semibold tracking-tight"
        >
          <BookOpen className="size-5 text-primary" aria-hidden />
          <span>AzerothCMS</span>
        </Link>
        <nav aria-label="主导航" className="flex items-center gap-1">
          <Link href="/" className={buttonVariants({ variant: "ghost" })}>
            首页
          </Link>
          <Link href="/items" className={buttonVariants({ variant: "ghost" })}>
            物品
          </Link>
          <ThemeToggle />
        </nav>
      </div>
    </header>
  )
}
