"use client"

import { useEffect, useRef, useState } from "react"
import { PackageSearch } from "lucide-react"
import { itemIconUrl, loadItemIcon } from "@/lib/item-icon"

type ItemIconProps = {
  version: string
  fileDataId: number | null
  name: string
}

function Icon({ version, fileDataId, name }: ItemIconProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const available = itemIconUrl(version, fileDataId) !== null
  const [state, setState] = useState<"loading" | "ready" | "unavailable">(
    available ? "loading" : "unavailable"
  )

  useEffect(() => {
    if (!available) return
    const controller = new AbortController()
    // A discarded Strict Mode render is cancelled before starting the fetch.
    queueMicrotask(async () => {
      if (controller.signal.aborted) return
      try {
        const icon = await loadItemIcon(version, fileDataId, controller.signal)
        if (controller.signal.aborted) return
        const target = canvas.current
        const context = target?.getContext("2d")
        if (!target || !context) throw new Error("Canvas unavailable")
        target.width = icon.width
        target.height = icon.height
        context.putImageData(
          new ImageData(icon.rgba, icon.width, icon.height),
          0,
          0
        )
        setState("ready")
      } catch {
        if (!controller.signal.aborted) setState("unavailable")
      }
    })
    return () => controller.abort()
  }, [available, fileDataId, version])

  return (
    <figure className="flex shrink-0 flex-col items-center gap-1">
      <div
        role="img"
        aria-label={`${name}的物品图标`}
        data-icon-state={state}
        className="relative grid size-16 place-items-center overflow-hidden rounded-md border bg-muted text-muted-foreground"
      >
        <PackageSearch
          className={state === "ready" ? "hidden" : "size-8"}
          aria-hidden="true"
        />
        <canvas
          ref={canvas}
          width={64}
          height={64}
          className={state === "ready" ? "size-full object-contain" : "hidden"}
          aria-hidden="true"
        />
      </div>
      {available ? (
        <figcaption className="text-xs text-muted-foreground">
          <a
            href="https://wago.tools/apis"
            target="_blank"
            rel="noreferrer"
            className="underline-offset-4 hover:underline"
          >
            Wago 图标源
          </a>
        </figcaption>
      ) : null}
      {state === "unavailable" ? (
        <span className="sr-only">图标暂不可用</span>
      ) : null}
    </figure>
  )
}

export function ItemIcon(props: ItemIconProps) {
  return <Icon key={`${props.version}:${props.fileDataId}`} {...props} />
}
