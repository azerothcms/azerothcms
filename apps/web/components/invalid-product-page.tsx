import { CircleAlert } from "lucide-react"
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@workspace/ui/components/alert"

export function InvalidProductPage({
  reason,
}: { reason?: "ambiguous" | "unavailable" } = {}) {
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <Alert variant="destructive">
        <CircleAlert />
        <AlertTitle>
          {reason === "ambiguous"
            ? "短 Build 编号不唯一"
            : reason === "unavailable"
              ? "游戏数据暂时不可用"
              : "无效的游戏版本"}
        </AlertTitle>
        <AlertDescription>
          {reason === "ambiguous"
            ? "请指定完整四段 Build 版本。"
            : reason === "unavailable"
              ? "请稍后重试。"
              : "本站只支持无限服（wowf），不得重复指定或使用与页面路径冲突的 product / build 参数。"}
        </AlertDescription>
      </Alert>
    </div>
  )
}
