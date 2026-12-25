"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  BookOpen,
  Terminal,
  Layers,
  Database,
  RefreshCw,
  Braces,
  PanelsTopLeft,
  GitCommitHorizontal,
  ClipboardCheck,
  Rocket,
} from "lucide-react"

const pages = [
  ["/", "项目概览", BookOpen],
  ["/setup", "本地开发", Terminal],
  ["/architecture", "架构与边界", Layers],
  ["/roadmap", "开发路线图", ClipboardCheck],
  ["/database", "MySQL 数据模型", Database],
  ["/sync", "Wago 数据同步", RefreshCw],
  ["/builds", "历史 Build 目录", Layers],
  ["/api", "物品查询接口", Braces],
  ["/frontend", "页面与组件", PanelsTopLeft],
  ["/contributing", "协作与提交", GitCommitHorizontal],
  ["/testing", "测试与验收", ClipboardCheck],
  ["/operations", "发布与恢复", Rocket],
] as const

export function Navigation() {
  const pathname = usePathname()
  return (
    <nav
      aria-label="开发手册目录"
      className="grid grid-cols-2 gap-1 self-start md:sticky md:top-24 md:max-h-[calc(100dvh-7rem)] md:grid-cols-1 md:overflow-auto"
    >
      {pages.map(([href, label, Icon]) => (
        <Link
          key={href}
          href={href}
          aria-current={pathname === href ? "page" : undefined}
          className="flex items-center gap-2 rounded-md px-2 py-2 text-sm text-zinc-400 hover:bg-muted hover:text-foreground aria-[current=page]:bg-amber-400/10 aria-[current=page]:text-amber-300"
        >
          <Icon size={16} aria-hidden />
          {label}
        </Link>
      ))}
    </nav>
  )
}
