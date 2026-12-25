import type { Metadata } from "next"
import { GeistSans } from "geist/font/sans"
import { GeistMono } from "geist/font/mono"
import "@workspace/ui/globals.css"
import { ThemeProvider } from "@/components/theme-provider"
import { HeaderLinks, SiteHeader } from "@/components/site-header"
import { Suspense, type CSSProperties } from "react"
import { cn } from "@workspace/ui/lib/utils"

const fontVariables = {
  "--font-sans": "var(--font-geist-sans)",
  "--font-mono": "var(--font-geist-mono)",
} as CSSProperties

export const metadata: Metadata = {
  title: {
    default: "AzerothCMS · 魔兽世界数据库",
    template: "%s | AzerothCMS",
  },
  description: "查询魔兽世界物品与版本数据。",
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="zh-CN"
      suppressHydrationWarning
      style={fontVariables}
      className={cn(
        "antialiased",
        GeistMono.variable,
        "font-sans",
        GeistSans.variable
      )}
    >
      <body>
        <ThemeProvider>
          <div className="flex min-h-svh flex-col">
            <Suspense fallback={<HeaderLinks />}>
              <SiteHeader />
            </Suspense>
            <main className="flex-1">{children}</main>
            <footer className="border-t px-4 py-5 text-center text-xs text-muted-foreground">
              AzerothCMS · 游戏数据来自{" "}
              <a
                href="https://wago.tools/"
                className="underline underline-offset-4"
              >
                Wago.Tools
              </a>
            </footer>
          </div>
        </ThemeProvider>
      </body>
    </html>
  )
}
