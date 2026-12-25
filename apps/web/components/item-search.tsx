import { Search } from "lucide-react"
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
}: {
  query?: string
  product?: Product
}) {
  return (
    <form action="/items" method="get" role="search">
      {product !== DEFAULT_PRODUCT && (
        <input type="hidden" name="product" value={product} />
      )}
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="item-search" className="sr-only">
            物品名称或 ID
          </FieldLabel>
          <InputGroup className="h-12">
            <InputGroupAddon>
              <Search aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              id="item-search"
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
