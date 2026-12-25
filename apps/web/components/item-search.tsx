import { Search } from "lucide-react"
import { productHref } from "@/lib/product-query"
import { DEFAULT_PRODUCT, type Product } from "@workspace/database/products"
import { Field, FieldGroup, FieldLabel } from "@workspace/ui/components/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@workspace/ui/components/input-group"

export function ItemSearch({
  query = "",
  product = DEFAULT_PRODUCT,
  build,
  quality,
  classId,
  pageSize = 20,
  invalid = false,
}: {
  query?: string
  product?: Product
  build?: string
  quality?: number
  classId?: number
  pageSize?: number
  invalid?: boolean
}) {
  return (
    <form
      action={productHref("/items", product, undefined, build)}
      method="get"
      role="search"
    >
      {quality !== undefined && (
        <input type="hidden" name="quality" value={quality} />
      )}
      {classId !== undefined && (
        <input type="hidden" name="classId" value={classId} />
      )}
      {pageSize !== 20 && (
        <input type="hidden" name="pageSize" value={pageSize} />
      )}
      <FieldGroup>
        <Field data-invalid={invalid || undefined}>
          <FieldLabel htmlFor="item-search" className="sr-only">
            物品名称或 ID
          </FieldLabel>
          <InputGroup className="h-12">
            <InputGroupAddon>
              <Search aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              id="item-search"
              aria-invalid={invalid || undefined}
              name="q"
              type="search"
              placeholder="搜索物品名称或 ID，例如 25"
              defaultValue={query}
              maxLength={80}
              autoComplete="off"
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton type="submit" variant="default" size="sm">
                搜索
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </Field>
      </FieldGroup>
    </form>
  )
}
