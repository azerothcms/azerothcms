"use client"

import { useState } from "react"
import type { Product } from "@workspace/database/products"
import { productHref } from "@/lib/product-query"
import { Button } from "@workspace/ui/components/button"
import { Field, FieldGroup, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"

type LabelOption = { id: number; name: string }

function OptionalNumericField({
  label,
  name,
  initial,
  options,
  invalid = false,
}: {
  label: string
  name: string
  initial?: number
  options: LabelOption[]
  invalid?: boolean
}) {
  const [value, setValue] = useState(
    initial === undefined ? "" : String(initial)
  )
  const unmapped =
    value !== "" && !options.some((option) => String(option.id) === value)
  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor={name}>{label}</FieldLabel>
      {options.length ? (
        <select
          id={name}
          aria-invalid={invalid || undefined}
          name={value === "" ? undefined : name}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className="h-8 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive"
        >
          <option value="">不限</option>
          {unmapped && <option value={value}>ID {value}（未映射）</option>}
          {options.map(({ id, name: text }) => (
            <option key={id} value={id}>
              {text}（ID {id}）
            </option>
          ))}
        </select>
      ) : (
        <Input
          id={name}
          aria-invalid={invalid || undefined}
          name={value === "" ? undefined : name}
          type="number"
          min={0}
          max={4294967295}
          step={1}
          inputMode="numeric"
          placeholder="不限"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      )}
    </Field>
  )
}

export function ItemFilters({
  product,
  build,
  query,
  quality,
  classId,
  pageSize,
  qualityOptions = [],
  classOptions = [],
  invalidField,
}: {
  product: Product
  build?: string
  query: string
  quality?: number
  classId?: number
  pageSize: number
  qualityOptions?: LabelOption[]
  classOptions?: LabelOption[]
  invalidField?: string
}) {
  return (
    <form
      action={productHref("/items", product, undefined, build)}
      method="get"
      aria-label="物品筛选"
    >
      {query && <input type="hidden" name="q" value={query} />}
      <FieldGroup className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <OptionalNumericField
          label="品质 ID"
          name="quality"
          initial={quality}
          options={qualityOptions}
          invalid={invalidField === "quality"}
        />
        <OptionalNumericField
          label="类别 ID"
          name="classId"
          initial={classId}
          options={classOptions}
          invalid={invalidField === "classId"}
        />
        <Field data-invalid={invalidField === "pageSize" || undefined}>
          <FieldLabel htmlFor="pageSize">每页数量</FieldLabel>
          <Input
            id="pageSize"
            aria-invalid={invalidField === "pageSize" || undefined}
            name="pageSize"
            type="number"
            min={1}
            max={100}
            step={1}
            required
            inputMode="numeric"
            defaultValue={pageSize}
          />
        </Field>
        <Field>
          <Button type="submit">应用筛选</Button>
        </Field>
        {(!qualityOptions.length || !classOptions.length) && (
          <p className="text-sm text-muted-foreground sm:col-span-2">
            无可用的名称选项时，仍可输入数字 ID 筛选。
          </p>
        )}
      </FieldGroup>
    </form>
  )
}
