CREATE TABLE `game_build_releases` (
	`product` varchar(32) NOT NULL,
	`locale` varchar(8) NOT NULL,
	`build_id` int unsigned NOT NULL,
	`run_id` int unsigned NOT NULL,
	CONSTRAINT `game_build_releases_product_locale_build_id_pk` PRIMARY KEY(`product`,`locale`,`build_id`)
);
--> statement-breakpoint
ALTER TABLE `sync_runs` ADD CONSTRAINT `run_build_identity` UNIQUE(`id`,`locale`,`product`,`build_id`);--> statement-breakpoint
ALTER TABLE `game_build_releases` ADD CONSTRAINT `build_release_run` FOREIGN KEY (`run_id`,`locale`,`product`,`build_id`) REFERENCES `sync_runs`(`id`,`locale`,`product`,`build_id`) ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
INSERT INTO game_build_releases (product, locale, build_id, run_id)
SELECT r.product, r.locale, s.build_id, r.run_id
FROM game_releases r
INNER JOIN sync_runs s ON s.id = r.run_id AND s.locale = r.locale AND s.product = r.product
WHERE s.status = 'ready' AND BINARY r.product = 'wowf';
