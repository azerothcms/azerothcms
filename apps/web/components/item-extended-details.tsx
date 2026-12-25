import type { ItemDetails } from "@workspace/database"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Separator } from "@workspace/ui/components/separator"
import {
  basicDamageDps,
  copperValue,
  damageRangeText,
  delayValue,
  labelValue,
  rawNumber,
} from "@/lib/item-presentation"

export function ItemExtendedDetails({
  details,
}: {
  details: ItemDetails | null
}) {
  const dps = details
    ? basicDamageDps(details.damageRanges, details.itemDelay)
    : null
  return (
    <section
      data-item-details={details === null ? "not-ready" : "ready"}
      className="flex min-w-0 flex-col gap-4"
      aria-label="物品战斗与使用信息"
    >
      {details === null ? (
        <p className="text-sm text-muted-foreground">
          当前批次尚未同步扩展物品详情。
        </p>
      ) : (
        <>
          <dl className="grid gap-4 sm:grid-cols-2">
            {details.bonding !== 0 && (
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="text-sm text-muted-foreground">绑定</dt>
                <dd className="font-medium break-words">
                  {labelValue(details.bindingName, details.bonding)}
                </dd>
              </div>
            )}
            <div className="flex min-w-0 flex-col gap-2 sm:col-span-2">
              <dt className="text-sm text-muted-foreground">原始基础伤害</dt>
              {details.damageRanges === null ? (
                <dd className="text-muted-foreground">未收录</dd>
              ) : (
                <>
                  <dd className="flex flex-wrap gap-x-4 gap-y-1">
                    {details.damageRanges.map((range, index) => (
                      <span
                        key={index}
                        data-damage-pair={index + 1}
                        className="font-medium tabular-nums"
                      >
                        第 {index + 1} 对：{damageRangeText(range)}
                      </span>
                    ))}
                  </dd>
                  <dd className="text-xs text-muted-foreground">
                    来自当前版本的原始伤害对，未计算客户端缩放或其他战斗修正。
                  </dd>
                </>
              )}
            </div>
            {dps !== null && (
              <div className="flex min-w-0 flex-col gap-1 sm:col-span-2">
                <dt className="text-sm text-muted-foreground">
                  基础 DPS（参考）
                </dt>
                <dd
                  data-base-dps={dps.toFixed(2)}
                  className="text-lg font-semibold tabular-nums"
                >
                  {dps.toFixed(2)}
                </dd>
                <dd className="text-xs text-muted-foreground">
                  按唯一非零原始伤害对及原始攻击间隔计算，未计缩放、属性与光环。
                </dd>
              </div>
            )}
            {details.damageType !== null && (
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="text-sm text-muted-foreground">伤害类型 ID</dt>
                <dd className="font-medium tabular-nums">
                  {rawNumber(details.damageType)}
                </dd>
              </div>
            )}
            {[
              ["攻击间隔", delayValue(details.itemDelay)],
              ["最大耐久", rawNumber(details.maxDurability)],
              ["需求等级", rawNumber(details.requiredLevel)],
            ].map(([label, value]) => (
              <div key={label} className="flex min-w-0 flex-col gap-1">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="font-medium break-words tabular-nums">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          <Separator />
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
    </section>
  )
}

export function ItemTradeDetails({ details }: { details: ItemDetails | null }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>交易与携带</CardTitle>
        <CardDescription>
          客户端原始基础价，不是实时商人折扣或拍卖行价格。
        </CardDescription>
      </CardHeader>
      <CardContent>
        {details === null ? (
          <p className="text-sm text-muted-foreground">
            当前批次尚未同步交易与携带属性。
          </p>
        ) : (
          <dl className="flex flex-col gap-4">
            {[
              ["基础购买价", copperValue(details.buyPrice)],
              ["基础出售价", copperValue(details.sellPrice)],
              ["堆叠数量", rawNumber(details.stackable)],
              ["携带上限", rawNumber(details.maxCount)],
              ["商人堆叠量", rawNumber(details.vendorStackCount)],
            ].map(([label, value]) => (
              <div key={label} className="flex min-w-0 flex-col gap-1">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="font-medium break-words tabular-nums">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  )
}
