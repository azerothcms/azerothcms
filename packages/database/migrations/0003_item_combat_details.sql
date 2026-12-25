CREATE TABLE `game_item_bind_types` (
	`run_id` int unsigned NOT NULL,
	`locale` varchar(8) NOT NULL,
	`bonding` int unsigned NOT NULL,
	`name` varchar(255) NOT NULL,
	CONSTRAINT `game_item_bind_types_run_id_locale_bonding_pk` PRIMARY KEY(`run_id`,`locale`,`bonding`)
);
--> statement-breakpoint
CREATE TABLE `game_item_inventory_types` (
	`run_id` int unsigned NOT NULL,
	`locale` varchar(8) NOT NULL,
	`inventory_type` int unsigned NOT NULL,
	`name` varchar(255) NOT NULL,
	CONSTRAINT `game_item_inventory_types_run_id_locale_inventory_type_pk` PRIMARY KEY(`run_id`,`locale`,`inventory_type`)
);
--> statement-breakpoint
ALTER TABLE `game_item_details` ADD `bonding` int unsigned;--> statement-breakpoint
ALTER TABLE `game_item_details` ADD `damage_type` int unsigned;--> statement-breakpoint
ALTER TABLE `game_item_details` ADD `min_damage_0` int unsigned;--> statement-breakpoint
ALTER TABLE `game_item_details` ADD `max_damage_0` int unsigned;--> statement-breakpoint
ALTER TABLE `game_item_details` ADD `min_damage_1` int unsigned;--> statement-breakpoint
ALTER TABLE `game_item_details` ADD `max_damage_1` int unsigned;--> statement-breakpoint
ALTER TABLE `game_item_details` ADD `min_damage_2` int unsigned;--> statement-breakpoint
ALTER TABLE `game_item_details` ADD `max_damage_2` int unsigned;--> statement-breakpoint
ALTER TABLE `game_item_details` ADD `min_damage_3` int unsigned;--> statement-breakpoint
ALTER TABLE `game_item_details` ADD `max_damage_3` int unsigned;--> statement-breakpoint
ALTER TABLE `game_item_details` ADD `min_damage_4` int unsigned;--> statement-breakpoint
ALTER TABLE `game_item_details` ADD `max_damage_4` int unsigned;--> statement-breakpoint
ALTER TABLE `game_item_bind_types` ADD CONSTRAINT `bind_type_run_locale` FOREIGN KEY (`run_id`,`locale`) REFERENCES `sync_runs`(`id`,`locale`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `game_item_inventory_types` ADD CONSTRAINT `inventory_type_run_locale` FOREIGN KEY (`run_id`,`locale`) REFERENCES `sync_runs`(`id`,`locale`) ON DELETE no action ON UPDATE no action;