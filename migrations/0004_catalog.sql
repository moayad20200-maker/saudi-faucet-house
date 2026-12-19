CREATE TABLE `brands` (
	`id` text PRIMARY KEY NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text NOT NULL,
	`slug_ar` text NOT NULL,
	`slug_en` text NOT NULL,
	`logo_r2_key` text,
	`page_content_ar` text,
	`page_content_en` text,
	`meta_title_ar` text,
	`meta_title_en` text,
	`sort` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `brands_slug_ar_uq` ON `brands` (`slug_ar`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `brands_slug_en_uq` ON `brands` (`slug_en`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE TABLE `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`parent_id` text,
	`name_ar` text NOT NULL,
	`name_en` text NOT NULL,
	`slug_ar` text NOT NULL,
	`slug_en` text NOT NULL,
	`room` text,
	`description_ar` text,
	`description_en` text,
	`sort` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "categories_room_chk" CHECK("categories"."room" IS NULL OR "categories"."room" IN ('kitchen','bathroom'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `categories_slug_ar_uq` ON `categories` (`slug_ar`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `categories_slug_en_uq` ON `categories` (`slug_en`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX `categories_parent_idx` ON `categories` (`parent_id`,`sort`);--> statement-breakpoint
CREATE TABLE `inventory_movements` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`variant_id` text NOT NULL,
	`delta` integer NOT NULL,
	`reason` text NOT NULL,
	`ref_id` text,
	`actor_id` text,
	`at` integer NOT NULL,
	FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `inventory_variant_idx` ON `inventory_movements` (`variant_id`,`at`);--> statement-breakpoint
CREATE TABLE `media` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`variant_id` text,
	`kind` text NOT NULL,
	`r2_key` text NOT NULL,
	`variants_json` text,
	`alt_ar` text,
	`alt_en` text,
	`width` integer,
	`height` integer,
	`sort` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `media_product_idx` ON `media` (`product_id`,`sort`);--> statement-breakpoint
CREATE TABLE `price_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`variant_id` text NOT NULL,
	`price_halalas` integer NOT NULL,
	`compare_at_halalas` integer,
	`changed_by` text,
	`changed_at` integer NOT NULL,
	FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`changed_by`) REFERENCES `admin_users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `price_history_variant_idx` ON `price_history` (`variant_id`,`changed_at`);--> statement-breakpoint
CREATE TABLE `product_categories` (
	`product_id` text NOT NULL,
	`category_id` text NOT NULL,
	PRIMARY KEY(`product_id`, `category_id`),
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `product_categories_cat_idx` ON `product_categories` (`category_id`,`product_id`);--> statement-breakpoint
CREATE TABLE `product_compat_models` (
	`product_id` text NOT NULL,
	`compatible_model_code` text NOT NULL,
	PRIMARY KEY(`product_id`, `compatible_model_code`),
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `compat_model_idx` ON `product_compat_models` (`compatible_model_code`);--> statement-breakpoint
CREATE TABLE `product_relations` (
	`from_product_id` text NOT NULL,
	`to_product_id` text NOT NULL,
	`type` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`from_product_id`, `to_product_id`, `type`),
	FOREIGN KEY (`from_product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "relations_self_chk" CHECK("product_relations"."from_product_id" <> "product_relations"."to_product_id")
);
--> statement-breakpoint
CREATE TABLE `product_specs` (
	`product_id` text NOT NULL,
	`attribute_id` text NOT NULL,
	`value_key` text,
	`value_ar` text,
	`value_en` text,
	`value_num` real,
	PRIMARY KEY(`product_id`, `attribute_id`),
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`attribute_id`) REFERENCES `spec_attributes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `specs_attr_key_idx` ON `product_specs` (`attribute_id`,`value_key`);--> statement-breakpoint
CREATE INDEX `specs_attr_num_idx` ON `product_specs` (`attribute_id`,`value_num`);--> statement-breakpoint
CREATE TABLE `product_variants` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`sku` text NOT NULL,
	`barcode` text,
	`finish` text,
	`size` text,
	`mount_type` text,
	`price_halalas` integer NOT NULL,
	`compare_at_halalas` integer,
	`cost_halalas` integer,
	`weight_g` integer,
	`length_mm` integer,
	`width_mm` integer,
	`height_mm` integer,
	`stock_qty` integer DEFAULT 0 NOT NULL,
	`reserved_qty` integer DEFAULT 0 NOT NULL,
	`low_stock_threshold` integer DEFAULT 3 NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "variants_price_chk" CHECK("product_variants"."price_halalas" >= 0),
	CONSTRAINT "variants_compare_chk" CHECK("product_variants"."compare_at_halalas" IS NULL OR "product_variants"."compare_at_halalas" > "product_variants"."price_halalas"),
	CONSTRAINT "variants_stock_chk" CHECK("product_variants"."stock_qty" >= 0 AND "product_variants"."reserved_qty" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `variants_sku_uq` ON `product_variants` (`sku`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX `variants_product_idx` ON `product_variants` (`product_id`,`sort`);--> statement-breakpoint
CREATE TABLE `products` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text,
	`model_code` text NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text NOT NULL,
	`slug_ar` text NOT NULL,
	`slug_en` text NOT NULL,
	`description_ar` text,
	`description_en` text,
	`in_the_box_ar` text,
	`in_the_box_en` text,
	`country_of_origin` text,
	`warranty_months` integer,
	`status` text DEFAULT 'draft' NOT NULL,
	`publish_at` integer,
	`meta_title_ar` text,
	`meta_title_en` text,
	`meta_desc_ar` text,
	`meta_desc_en` text,
	`min_price_halalas` integer,
	`max_discount_bp` integer DEFAULT 0 NOT NULL,
	`in_stock` integer DEFAULT false NOT NULL,
	`sales_count` integer DEFAULT 0 NOT NULL,
	`rating_avg_x100` integer DEFAULT 0 NOT NULL,
	`rating_count` integer DEFAULT 0 NOT NULL,
	`search_text` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`brand_id`) REFERENCES `brands`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "products_status_chk" CHECK("products"."status" IN ('draft','published','hidden','discontinued'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `products_slug_ar_uq` ON `products` (`slug_ar`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `products_slug_en_uq` ON `products` (`slug_en`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `products_brand_model_uq` ON `products` (`brand_id`,`model_code`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX `products_status_publish_idx` ON `products` (`status`,`publish_at`);--> statement-breakpoint
CREATE INDEX `products_listing_idx` ON `products` (`status`,`min_price_halalas`);--> statement-breakpoint
CREATE TABLE `search_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`query_norm` text NOT NULL,
	`results_count` integer NOT NULL,
	`clicked_product_id` text,
	`locale` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `search_logs_created_idx` ON `search_logs` (`created_at`);--> statement-breakpoint
CREATE INDEX `search_logs_zero_idx` ON `search_logs` (`results_count`,`created_at`);--> statement-breakpoint
CREATE TABLE `search_synonyms` (
	`group_id` text NOT NULL,
	`term_norm` text NOT NULL,
	PRIMARY KEY(`group_id`, `term_norm`)
);
--> statement-breakpoint
CREATE INDEX `synonyms_term_idx` ON `search_synonyms` (`term_norm`);--> statement-breakpoint
CREATE TABLE `spec_attributes` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text NOT NULL,
	`type` text NOT NULL,
	`unit` text,
	`filterable` integer DEFAULT false NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "spec_type_chk" CHECK("spec_attributes"."type" IN ('enum','number','text','bool'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `spec_attributes_key_unique` ON `spec_attributes` (`key`);