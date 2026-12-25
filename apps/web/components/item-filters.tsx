"use client"

import { useState } from "react"
import { DEFAULT_PRODUCT, type Product } from "@workspace/database/products"
import { Button } from "@workspace/ui/components/button"
import { Field, FieldGroup, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"

function OptionalNumericField({
  label,
  name,
  initial,
  invalid = false,
}: {
  label: string
  name: string
  initial?: number
  invalid?: boolean
}) {
  const [value, setValue] = useState(
    initial === undefined ? "" : String(initial)
  )
  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor={name}>{label}</FieldLabel>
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
    </Field>
  )
}

export function ItemFilters({
  product,
  query,
  quality,
  classId,
  pageSize,
  invalidField,
}: {
  product: Product
  query: string
  quality?: number
  classId?: number
  pageSize: number
  invalidField?: string
}) {
  return (
    <form action="/items" method="get" aria-label="物品筛选">
      {product !== DEFAULT_PRODUCT && (
        <input type="hidden" name="product" value={product} />
      )}
      {query && <input type="hidden" name="q" value={query} />}
      <FieldGroup className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <OptionalNumericField
          label="品质 ID"
          name="quality"
          initial={quality}
          invalid={invalidField === "quality"}
        />
        <OptionalNumericField
          label="类别 ID"
          name="classId"
          initial={classId}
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
      </FieldGroup>
    </form>
  )
}
