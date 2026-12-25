import type { ItemDetails } from "@workspace/database"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"

function numericValue(value: number | null) {
  if (value === null) return "未知"
  return value < 0 ? `${value}（原始值，含义未确认）` : String(value)
}

function copperValue(value: number | null) {
  return value === null ? "未知" : `${value} 铜币`
}

function delayValue(value: number | null) {
  return value === null ? "未知" : `${value / 1000} 秒（${value} 毫秒）`
}

export function ItemExtendedDetails({
  details,
}: {
  details: ItemDetails | null
}) {
  return (
    <Card data-item-details={details === null ? "not-ready" : "ready"}>
      <CardHeader>
        <CardTitle>扩展物品信息</CardTitle>
        <CardDescription>
          当前发布批次中的原始数值，不推断缺失属性或特殊负值的含义
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {details === null ? (
          <p className="text-sm text-muted-foreground">
            当前批次尚未同步扩展物品详情。
          </p>
        ) : (
          <>
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[
                ["需求等级", numericValue(details.requiredLevel)],
                ["堆叠数量", numericValue(details.stackable)],
                ["携带上限", numericValue(details.maxCount)],
                ["基础购买价", copperValue(details.buyPrice)],
                ["基础出售价", copperValue(details.sellPrice)],
                ["商人堆叠量", numericValue(details.vendorStackCount)],
                ["最大耐久", numericValue(details.maxDurability)],
                ["攻击间隔", delayValue(details.itemDelay)],
              ].map(([label, value]) => (
                <div key={label} className="flex min-w-0 flex-col gap-1">
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="font-medium break-words tabular-nums">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
            <div className="flex min-w-0 flex-col gap-2">
              <h2 className="text-sm font-medium">物品说明</h2>
              {details.description === null ? (
                <p className="text-sm text-muted-foreground">说明未同步。</p>
              ) : details.description === "" ? (
                <p className="text-sm text-muted-foreground">
                  源数据未提供说明。
                </p>
              ) : (
                <p className="text-sm break-words whitespace-pre-wrap">
                  {details.description}
                </p>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
