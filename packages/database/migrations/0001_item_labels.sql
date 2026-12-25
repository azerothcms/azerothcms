CREATE TABLE `game_item_classes` (
	`run_id` int unsigned NOT NULL,
	`locale` varchar(8) NOT NULL,
	`class_id` int unsigned NOT NULL,
	`name` varchar(255) NOT NULL,
	CONSTRAINT `game_item_classes_run_id_locale_class_id_pk` PRIMARY KEY(`run_id`,`locale`,`class_id`)
);
--> statement-breakpoint
CREATE TABLE `game_item_qualities` (
	`run_id` int unsigned NOT NULL,
	`locale` varchar(8) NOT NULL,
	`quality_id` int unsigned NOT NULL,
	`name` varchar(255) NOT NULL,
	CONSTRAINT `game_item_qualities_run_id_locale_quality_id_pk` PRIMARY KEY(`run_id`,`locale`,`quality_id`)
);
--> statement-breakpoint
CREATE TABLE `game_item_subclasses` (
	`run_id` int unsigned NOT NULL,
	`locale` varchar(8) NOT NULL,
	`class_id` int unsigned NOT NULL,
	`subclass_id` int unsigned NOT NULL,
	`name` varchar(255) NOT NULL,
	CONSTRAINT `game_item_subclasses_run_id_locale_class_id_subclass_id_pk` PRIMARY KEY(`run_id`,`locale`,`class_id`,`subclass_id`)
);
--> statement-breakpoint
ALTER TABLE `game_item_classes` ADD CONSTRAINT `class_run_locale` FOREIGN KEY (`run_id`,`locale`) REFERENCES `sync_runs`(`id`,`locale`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `game_item_qualities` ADD CONSTRAINT `quality_run_locale` FOREIGN KEY (`run_id`,`locale`) REFERENCES `sync_runs`(`id`,`locale`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `game_item_subclasses` ADD CONSTRAINT `subclass_run_locale` FOREIGN KEY (`run_id`,`locale`) REFERENCES `sync_runs`(`id`,`locale`) ON DELETE no action ON UPDATE no action;