CREATE TABLE `game_builds` (
	`id` int unsigned AUTO_INCREMENT NOT NULL,
	`product` varchar(32) NOT NULL,
	`version` varchar(64) NOT NULL,
	CONSTRAINT `game_builds_id` PRIMARY KEY(`id`),
	CONSTRAINT `build_version` UNIQUE(`product`,`version`),
	CONSTRAINT `build_product` UNIQUE(`id`,`product`)
);
--> statement-breakpoint
CREATE TABLE `game_item_locales` (
	`run_id` int unsigned NOT NULL,
	`locale` varchar(8) NOT NULL,
	`item_id` int unsigned NOT NULL,
	`name` varchar(255) NOT NULL,
	CONSTRAINT `game_item_locales_run_id_locale_item_id_pk` PRIMARY KEY(`run_id`,`locale`,`item_id`)
);
--> statement-breakpoint
CREATE TABLE `game_items` (
	`run_id` int unsigned NOT NULL,
	`item_id` int unsigned NOT NULL,
	`class_id` int unsigned,
	`subclass_id` int unsigned,
	`icon_file_data_id` int unsigned,
	`quality_id` int unsigned,
	`base_item_level` int unsigned,
	`inventory_type` int unsigned,
	CONSTRAINT `game_items_run_id_item_id_pk` PRIMARY KEY(`run_id`,`item_id`)
);
--> statement-breakpoint
CREATE TABLE `game_releases` (
	`product` varchar(32) NOT NULL,
	`locale` varchar(8) NOT NULL,
	`run_id` int unsigned NOT NULL,
	CONSTRAINT `game_releases_product_locale_pk` PRIMARY KEY(`product`,`locale`)
);
--> statement-breakpoint
CREATE TABLE `sync_runs` (
	`id` int unsigned AUTO_INCREMENT NOT NULL,
	`build_id` int unsigned NOT NULL,
	`product` varchar(32) NOT NULL,
	`locale` varchar(8) NOT NULL,
	`status` enum('loading','validating','ready','failed') NOT NULL DEFAULT 'loading',
	`started_at` timestamp NOT NULL DEFAULT (now()),
	`finished_at` timestamp,
	`item_rows` int unsigned NOT NULL DEFAULT 0,
	`sparse_rows` int unsigned NOT NULL DEFAULT 0,
	`matched_rows` int unsigned NOT NULL DEFAULT 0,
	`error` varchar(512),
	CONSTRAINT `sync_runs_id` PRIMARY KEY(`id`),
	CONSTRAINT `run_identity` UNIQUE(`id`,`locale`,`product`),
	CONSTRAINT `run_locale` UNIQUE(`id`,`locale`)
);
--> statement-breakpoint
ALTER TABLE `game_item_locales` ADD CONSTRAINT `text_item` FOREIGN KEY (`run_id`,`item_id`) REFERENCES `game_items`(`run_id`,`item_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `game_item_locales` ADD CONSTRAINT `text_locale` FOREIGN KEY (`run_id`,`locale`) REFERENCES `sync_runs`(`id`,`locale`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `game_items` ADD CONSTRAINT `game_items_run_id_sync_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `sync_runs`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `game_releases` ADD CONSTRAINT `release_run` FOREIGN KEY (`run_id`,`locale`,`product`) REFERENCES `sync_runs`(`id`,`locale`,`product`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sync_runs` ADD CONSTRAINT `run_build` FOREIGN KEY (`build_id`,`product`) REFERENCES `game_builds`(`id`,`product`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `item_name` ON `game_item_locales` (`run_id`,`locale`,`name`,`item_id`);