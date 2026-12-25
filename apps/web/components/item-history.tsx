"use client"

import { useEffect, useState } from "react"
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  CardDescription,
} from "@workspace/ui/components/card"
import { Field, FieldLabel } from "@workspace/ui/components/field"
import { Badge } from "@workspace/ui/components/badge"
import { Separator } from "@workspace/ui/components/separator"
import { ItemIcon } from "@/components/item-icon"
import {
  ItemExtendedDetails,
  ItemTradeDetails,
} from "@/components/item-extended-details"
import {
  labelValue,
  qualityTextClass,
  rawNumber,
} from "@/lib/item-presentation"
import { loadHistoryItem, type HistoryBuild } from "@/lib/item-history"
import { cn } from "@workspace/ui/lib/utils"

export function ItemHistory({
  id,
  currentVersion,
  builds,
  directoryStatus,
}: {
  id: number
  currentVersion: string
  builds: HistoryBuild[]
  directoryStatus: "ready" | "unavailable"
}) {
  const [version, setVersion] = useState("")
  const selected = builds.find((b) => b.version === version)
  const selectedRun = selected?.runId
  const [response, setResponse] = useState<{
    version: string
    runId: string
    result: Awaited<ReturnType<typeof loadHistoryItem>>
  } | null>(null)
  useEffect(() => {
    if (!version || !selectedRun) return
    const controller = new AbortController()
    void loadHistoryItem(
      id,
      { version, runId: selectedRun },
      controller.signal
    ).then((result) => {
      if (!controller.signal.aborted)
        setResponse({ version, runId: selectedRun, result })
    })
    return () => controller.abort()
  }, [id, version, selectedRun])
  const result =
    response?.version === version && response.runId === selectedRun
      ? response.result
      : undefined
  const item = result?.status === "ready" ? result.item : undefined
  const state =
    directoryStatus === "unavailable"
      ? "unavailable"
      : !builds.length
        ? "empty"
        : !selected
          ? "idle"
          : (result?.status ?? "loading")
  return (
    <Card data-history-state={state} className="min-w-0">
      <CardHeader>
        <CardTitle>历史版本</CardTitle>
        <CardDescription>
          仅展示已正式发布的历史 Build；当前版本 {currentVersion}{" "}
          的主信息保持不变。
        </CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        {directoryStatus === "unavailable" ? (
          <p role="alert">历史版本目录暂时不可用，请稍后重试。</p>
        ) : !builds.length ? (
          <p role="status" className="text-muted-foreground">
            暂无其他已发布的历史 Build。
          </p>
        ) : (
          <>
            <Field className="max-w-sm">
              <FieldLabel htmlFor="history-build">
                选择历史版本（Build）
              </FieldLabel>
              <select
                id="history-build"
                value={version}
                onChange={(e) => {
                  setResponse(null)
                  setVersion(e.target.value)
                }}
                className="h-9 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <option value="">请选择历史版本</option>
                {builds.map((b) => (
                  <option key={b.version} value={b.version}>
                    {b.version}
                  </option>
                ))}
              </select>
            </Field>
            {!selected ? (
              <p className="text-sm text-muted-foreground" role="status">
                选择版本以查看该物品的真实历史数据。
              </p>
            ) : !result ? (
              <p role="status">正在加载 {selected.version} 的物品数据…</p>
            ) : result.status === "missing" ? (
              <p role="status">所选历史版本未收录此物品。</p>
            ) : result.status === "changed" ? (
              <p role="alert">历史版本发布批次已变更，请刷新页面后重新选择。</p>
            ) : result.status === "not-published" ? (
              <p role="alert">所选历史版本已不再正式发布。</p>
            ) : result.status === "error" ? (
              <p role="alert">历史物品数据暂时不可用，请重新选择或稍后重试。</p>
            ) : (
              item && (
                <>
                  <Separator />
                  <div
                    data-history-version={selected.version}
                    data-history-run={selected.runId}
                    className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
                  >
                    <div className="flex min-w-0 flex-col gap-4">
                      <div className="flex flex-wrap gap-2">
                        <Badge variant="outline">
                          历史 Build {selected.version}
                        </Badge>
                        <Badge variant="secondary">
                          发布批次 #{selected.runId}
                        </Badge>
                      </div>
                      <div className="flex min-w-0 gap-4">
                        <ItemIcon
                          version={selected.version}
                          fileDataId={item.iconFileDataId}
                          name={item.name ?? "物品 #" + id}
                        />
                        <div className="min-w-0">
                          <h2
                            className={cn(
                              "text-xl font-semibold break-words",
                              qualityTextClass(item.qualityId)
                            )}
                          >
                            {item.name ?? "物品 #" + id}
                          </h2>
                          <p className="text-sm text-muted-foreground">
                            基础物品等级 {rawNumber(item.baseItemLevel)}
                          </p>
                        </div>
                      </div>
                      <dl className="grid gap-3 sm:grid-cols-2">
                        {[
                          [
                            "品质 ID",
                            labelValue(item.qualityName, item.qualityId),
                          ],
                          ["类别 ID", labelValue(item.className, item.classId)],
                          [
                            "子类 ID",
                            labelValue(item.subclassName, item.subclassId),
                          ],
                          [
                            "装备部位",
                            labelValue(
                              item.inventoryTypeName,
                              item.inventoryType
                            ),
                          ],
                        ].map(([label, value]) => (
                          <div key={label} className="min-w-0">
                            <dt className="text-sm text-muted-foreground">
                              {label}
                            </dt>
                            <dd className="font-medium break-words">{value}</dd>
                          </div>
                        ))}
                      </dl>
                      <ItemExtendedDetails details={item.details} />
                    </div>
                    <ItemTradeDetails details={item.details} />
                  </div>
                </>
              )
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
