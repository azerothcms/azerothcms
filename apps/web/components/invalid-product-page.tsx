import { CircleAlert } from "lucide-react"
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@workspace/ui/components/alert"

export function InvalidProductPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <Alert variant="destructive">
        <CircleAlert />
        <AlertTitle>无效的游戏版本</AlertTitle>
        <AlertDescription>
          请选择支持的游戏版本，不要重复指定或使用与页面路径冲突的 product
          参数。
        </AlertDescription>
      </Alert>
    </div>
  )
}
