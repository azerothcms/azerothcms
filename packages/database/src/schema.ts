import {
  foreignKey,
  index,
  int,
  mysqlEnum,
  mysqlTable,
  primaryKey,
  timestamp,
  text,
  unique,
  varchar,
} from "drizzle-orm/mysql-core"

const uint = (name: string) => int(name, { unsigned: true })
const product = () => varchar("product", { length: 32 }).notNull()
const locale = () => varchar("locale", { length: 8 }).notNull()

export const builds = mysqlTable(
  "game_builds",
  {
    id: uint("id").autoincrement().primaryKey(),
    product: product(),
    version: varchar("version", { length: 64 }).notNull(),
  },
  (t) => [
    unique("build_version").on(t.product, t.version),
    unique("build_product").on(t.id, t.product),
  ]
)

export const runs = mysqlTable(
  "sync_runs",
  {
    id: uint("id").autoincrement().primaryKey(),
    buildId: uint("build_id").notNull(),
    product: product(),
    locale: locale(),
    status: mysqlEnum("status", ["loading", "validating", "ready", "failed"])
      .notNull()
      .default("loading"),
    startedAt: timestamp("started_at").defaultNow().notNull(),
    finishedAt: timestamp("finished_at"),
    itemRows: uint("item_rows").notNull().default(0),
    sparseRows: uint("sparse_rows").notNull().default(0),
    matchedRows: uint("matched_rows").notNull().default(0),
    error: varchar("error", { length: 512 }),
  },
  (t) => [
    foreignKey({
      name: "run_build",
      columns: [t.buildId, t.product],
      foreignColumns: [builds.id, builds.product],
    }),
    unique("run_identity").on(t.id, t.locale, t.product),
    unique("run_locale").on(t.id, t.locale),
    unique("run_build_identity").on(t.id, t.locale, t.product, t.buildId),
  ]
)

export const items = mysqlTable(
  "game_items",
  {
    runId: uint("run_id")
      .notNull()
      .references(() => runs.id),
    itemId: uint("item_id").notNull(),
    classId: uint("class_id"),
    subclassId: uint("subclass_id"),
    iconFileDataId: uint("icon_file_data_id"),
    qualityId: uint("quality_id"),
    baseItemLevel: uint("base_item_level"),
    inventoryType: uint("inventory_type"),
  },
  (t) => [primaryKey({ columns: [t.runId, t.itemId] })]
)

export const itemLocales = mysqlTable(
  "game_item_locales",
  {
    runId: uint("run_id").notNull(),
    locale: locale(),
    itemId: uint("item_id").notNull(),
    name: varchar("name", { length: 255 }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.locale, t.itemId] }),
    foreignKey({
      name: "text_item",
      columns: [t.runId, t.itemId],
      foreignColumns: [items.runId, items.itemId],
    }),
    foreignKey({
      name: "text_locale",
      columns: [t.runId, t.locale],
      foreignColumns: [runs.id, runs.locale],
    }),
    index("item_name").on(t.runId, t.locale, t.name, t.itemId),
  ]
)

// Localized dictionary sidecars are scoped to the immutable item run.
export const itemClasses = mysqlTable(
  "game_item_classes",
  {
    runId: uint("run_id").notNull(),
    locale: locale(),
    classId: uint("class_id").notNull(),
    name: varchar("name", { length: 255 }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.locale, t.classId] }),
    foreignKey({
      name: "class_run_locale",
      columns: [t.runId, t.locale],
      foreignColumns: [runs.id, runs.locale],
    }),
  ]
)

export const itemSubclasses = mysqlTable(
  "game_item_subclasses",
  {
    runId: uint("run_id").notNull(),
    locale: locale(),
    classId: uint("class_id").notNull(),
    subclassId: uint("subclass_id").notNull(),
    name: varchar("name", { length: 255 }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.locale, t.classId, t.subclassId] }),
    foreignKey({
      name: "subclass_run_locale",
      columns: [t.runId, t.locale],
      foreignColumns: [runs.id, runs.locale],
    }),
  ]
)

export const itemQualities = mysqlTable(
  "game_item_qualities",
  {
    runId: uint("run_id").notNull(),
    locale: locale(),
    qualityId: uint("quality_id").notNull(),
    name: varchar("name", { length: 255 }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.locale, t.qualityId] }),
    foreignKey({
      name: "quality_run_locale",
      columns: [t.runId, t.locale],
      foreignColumns: [runs.id, runs.locale],
    }),
  ]
)

export const itemInventoryTypes = mysqlTable(
  "game_item_inventory_types",
  {
    runId: uint("run_id").notNull(),
    locale: locale(),
    inventoryType: uint("inventory_type").notNull(),
    name: varchar("name", { length: 255 }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.locale, t.inventoryType] }),
    foreignKey({
      name: "inventory_type_run_locale",
      columns: [t.runId, t.locale],
      foreignColumns: [runs.id, runs.locale],
    }),
  ]
)

export const itemBindTypes = mysqlTable(
  "game_item_bind_types",
  {
    runId: uint("run_id").notNull(),
    locale: locale(),
    bonding: uint("bonding").notNull(),
    name: varchar("name", { length: 255 }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.locale, t.bonding] }),
    foreignKey({
      name: "bind_type_run_locale",
      columns: [t.runId, t.locale],
      foreignColumns: [runs.id, runs.locale],
    }),
  ]
)

// Optional ItemSparse detail data follows the same pinned item and locale.
export const itemDetails = mysqlTable(
  "game_item_details",
  {
    runId: uint("run_id").notNull(),
    locale: locale(),
    itemId: uint("item_id").notNull(),
    requiredLevel: int("required_level"),
    stackable: int("stackable"),
    maxCount: int("max_count"),
    buyPrice: uint("buy_price"),
    sellPrice: uint("sell_price"),
    vendorStackCount: uint("vendor_stack_count"),
    maxDurability: uint("max_durability"),
    itemDelay: uint("item_delay"),
    description: text("description"),
    bonding: uint("bonding"),
    damageType: uint("damage_type"),
    minDamage0: uint("min_damage_0"),
    maxDamage0: uint("max_damage_0"),
    minDamage1: uint("min_damage_1"),
    maxDamage1: uint("max_damage_1"),
    minDamage2: uint("min_damage_2"),
    maxDamage2: uint("max_damage_2"),
    minDamage3: uint("min_damage_3"),
    maxDamage3: uint("max_damage_3"),
    minDamage4: uint("min_damage_4"),
    maxDamage4: uint("max_damage_4"),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.locale, t.itemId] }),
    foreignKey({
      name: "detail_item",
      columns: [t.runId, t.itemId],
      foreignColumns: [items.runId, items.itemId],
    }),
    foreignKey({
      name: "detail_run_locale",
      columns: [t.runId, t.locale],
      foreignColumns: [runs.id, runs.locale],
    }),
  ]
)

export const releases = mysqlTable(
  "game_releases",
  {
    product: product(),
    locale: locale(),
    runId: uint("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.product, t.locale] }),
    foreignKey({
      name: "release_run",
      columns: [t.runId, t.locale, t.product],
      foreignColumns: [runs.id, runs.locale, runs.product],
    }),
  ]
)

// Historical visibility is independent of the default release pointer.
export const buildReleases = mysqlTable(
  "game_build_releases",
  {
    product: product(),
    locale: locale(),
    buildId: uint("build_id").notNull(),
    runId: uint("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.product, t.locale, t.buildId] }),
    foreignKey({
      name: "build_release_run",
      columns: [t.runId, t.locale, t.product, t.buildId],
      foreignColumns: [runs.id, runs.locale, runs.product, runs.buildId],
    }),
  ]
)
