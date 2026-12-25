import "@workspace/ui/globals.css"
import type { Metadata } from "next"
import Link from "next/link"
import { BookOpen } from "lucide-react"
import { Navigation } from "./navigation"

export const metadata: Metadata = {
  title: {
    default: "开发手册 · AzerothCMS",
    template: "%s · AzerothCMS 开发手册",
  },
  description: "AzerothCMS 中文开发手册，涵盖本地开发、游戏数据、测试与发布。",
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="zh-CN" className="dark scroll-pt-24">
      <body className="antialiased">
        <header className="sticky top-0 z-10 border-b bg-background/95">
          <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-5">
            <Link href="/" className="flex items-center gap-3 font-bold">
              <BookOpen className="text-amber-400" aria-hidden />
              AzerothCMS
            </Link>
            <span className="border-l pl-3 text-sm text-muted-foreground">
              开发手册
            </span>
          </div>
        </header>
        <div className="mx-auto grid max-w-6xl gap-9 px-5 py-7 md:grid-cols-[13rem_minmax(0,1fr)] md:py-10">
          <Navigation />
          <main className="max-w-3xl min-w-0 space-y-4 pb-20 leading-8 wrap-anywhere [&_pre]:wrap-normal [&_section]:space-y-4">
            {children}
          </main>
        </div>
      </body>
    </html>
  )
}
