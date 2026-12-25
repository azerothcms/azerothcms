CREATE TABLE `game_item_details` (
	`run_id` int unsigned NOT NULL,
	`locale` varchar(8) NOT NULL,
	`item_id` int unsigned NOT NULL,
	`required_level` int,
	`stackable` int,
	`max_count` int,
	`buy_price` int unsigned,
	`sell_price` int unsigned,
	`vendor_stack_count` int unsigned,
	`max_durability` int unsigned,
	`item_delay` int unsigned,
	`description` text,
	CONSTRAINT `game_item_details_run_id_locale_item_id_pk` PRIMARY KEY(`run_id`,`locale`,`item_id`)
);
--> statement-breakpoint
ALTER TABLE `game_item_details` ADD CONSTRAINT `detail_item` FOREIGN KEY (`run_id`,`item_id`) REFERENCES `game_items`(`run_id`,`item_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `game_item_details` ADD CONSTRAINT `detail_run_locale` FOREIGN KEY (`run_id`,`locale`) REFERENCES `sync_runs`(`id`,`locale`) ON DELETE no action ON UPDATE no action;