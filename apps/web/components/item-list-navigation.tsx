import Link from "next/link"
import { ChevronLeft, ChevronRight, CircleAlert } from "lucide-react"
import { Button, buttonVariants } from "@workspace/ui/components/button"
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@workspace/ui/components/alert"
import { itemListHref, parseItemList } from "@/lib/item-query"

type ListInput = Extract<ReturnType<typeof parseItemList>, { valid: true }>

export function VersionChangedAlert({ input }: { input: ListInput }) {
  return (
    <Alert>
      <CircleAlert />
      <AlertTitle>游戏版本已变更</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-2">
        所选版本的发布批次已更新。刷新后从该版本第一页重新查询，原搜索条件会保留。
        <Link
          href={itemListHref({ ...input, page: 1, runId: undefined })}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          刷新所选版本
        </Link>
      </AlertDescription>
    </Alert>
  )
}

export function ItemPagination({
  input,
  runId,
  hasMore,
}: {
  input: ListInput
  runId: string
  hasMore: boolean
}) {
  const next = hasMore && input.page < 10000
  return (
    <nav
      aria-label="物品分页"
      className="flex flex-wrap items-center justify-center gap-3"
    >
      {input.page > 1 ? (
        <Link
          href={itemListHref({ ...input, runId, page: input.page - 1 })}
          className={buttonVariants({ variant: "outline" })}
          prefetch={false}
        >
          <ChevronLeft data-icon="inline-start" />
          上一页
        </Link>
      ) : (
        <Button variant="outline" disabled>
          <ChevronLeft data-icon="inline-start" />
          上一页
        </Button>
      )}
      <span aria-current="page" className="text-sm text-muted-foreground">
        第 {input.page} 页
      </span>
      {next ? (
        <Link
          href={itemListHref({ ...input, runId, page: input.page + 1 })}
          className={buttonVariants({ variant: "outline" })}
          prefetch={false}
        >
          下一页
          <ChevronRight data-icon="inline-end" />
        </Link>
      ) : (
        <Button variant="outline" disabled>
          下一页
          <ChevronRight data-icon="inline-end" />
        </Button>
      )}
      {hasMore && !next && (
        <p className="basis-full text-center text-sm text-muted-foreground">
          已到达可查询页数上限，请缩小搜索范围。
        </p>
      )}
    </nav>
  )
}
