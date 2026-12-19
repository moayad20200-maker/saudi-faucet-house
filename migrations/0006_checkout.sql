CREATE TABLE `cart_items` (
	`cart_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`qty` integer NOT NULL,
	`added_at` integer NOT NULL,
	PRIMARY KEY(`cart_id`, `variant_id`),
	FOREIGN KEY (`cart_id`) REFERENCES `carts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "cart_items_qty_chk" CHECK("cart_items"."qty" BETWEEN 1 AND 99)
);
--> statement-breakpoint
CREATE TABLE `carts` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `carts_token_hash_unique` ON `carts` (`token_hash`);--> statement-breakpoint
CREATE TABLE `cities` (
	`id` text PRIMARY KEY NOT NULL,
	`region_id` text NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`region_id`) REFERENCES `regions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `cities_region_idx` ON `cities` (`region_id`,`sort`);--> statement-breakpoint
CREATE TABLE `cod_blocklist` (
	`phone_e164` text PRIMARY KEY NOT NULL,
	`reason` text,
	`created_at` integer NOT NULL,
	`created_by` text,
	FOREIGN KEY (`created_by`) REFERENCES `admin_users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `coupon_redemptions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`coupon_id` text NOT NULL,
	`order_id` text NOT NULL,
	`phone_e164` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`coupon_id`) REFERENCES `coupons`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `coupon_redemptions_phone_idx` ON `coupon_redemptions` (`coupon_id`,`phone_e164`);--> statement-breakpoint
CREATE TABLE `coupons` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`kind` text NOT NULL,
	`value_bp` integer,
	`value_halalas` integer,
	`max_discount_halalas` integer,
	`min_subtotal_halalas` integer,
	`max_uses` integer,
	`used_count` integer DEFAULT 0 NOT NULL,
	`per_phone_limit` integer DEFAULT 1 NOT NULL,
	`starts_at` integer,
	`ends_at` integer,
	`active` integer DEFAULT true NOT NULL,
	`stackable` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "coupons_value_chk" CHECK(("coupons"."kind" = 'percent' AND "coupons"."value_bp" BETWEEN 1 AND 10000) OR ("coupons"."kind" = 'fixed' AND "coupons"."value_halalas" > 0)),
	CONSTRAINT "coupons_used_chk" CHECK("coupons"."used_count" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `coupons_code_unique` ON `coupons` (`code`);--> statement-breakpoint
CREATE TABLE `holidays` (
	`date` text PRIMARY KEY NOT NULL,
	`name_ar` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `order_discounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` text NOT NULL,
	`source` text NOT NULL,
	`ref_id` text,
	`code` text,
	`amount_halalas` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `order_discounts_order_idx` ON `order_discounts` (`order_id`);--> statement-breakpoint
CREATE TABLE `order_items` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`product_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`sku` text NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text NOT NULL,
	`finish_snapshot` text,
	`unit_price_halalas` integer NOT NULL,
	`qty` integer NOT NULL,
	`line_discount_halalas` integer DEFAULT 0 NOT NULL,
	`gross_halalas` integer NOT NULL,
	`vat_halalas` integer NOT NULL,
	`net_halalas` integer NOT NULL,
	`unit_cost_halalas_snapshot` integer,
	`weight_g` integer,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "order_items_qty_chk" CHECK("order_items"."qty" > 0)
);
--> statement-breakpoint
CREATE INDEX `order_items_order_idx` ON `order_items` (`order_id`);--> statement-breakpoint
CREATE TABLE `order_status_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` text NOT NULL,
	`from_status` text,
	`to_status` text NOT NULL,
	`reason` text,
	`actor_type` text NOT NULL,
	`actor_id` text,
	`at` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `order_status_history_order_idx` ON `order_status_history` (`order_id`,`at`);--> statement-breakpoint
CREATE TABLE `orders` (
	`id` text PRIMARY KEY NOT NULL,
	`number` text NOT NULL,
	`access_token_hash` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`status` text DEFAULT 'new' NOT NULL,
	`payment_method` text NOT NULL,
	`payment_status` text DEFAULT 'pending' NOT NULL,
	`customer_name` text NOT NULL,
	`contact_phone_e164` text NOT NULL,
	`contact_email` text,
	`region_id` text NOT NULL,
	`city_id` text NOT NULL,
	`address_enc` text NOT NULL,
	`shipping_zone_snapshot` text NOT NULL,
	`customer_note` text,
	`subtotal_halalas` integer NOT NULL,
	`discount_halalas` integer DEFAULT 0 NOT NULL,
	`shipping_halalas` integer DEFAULT 0 NOT NULL,
	`cod_fee_halalas` integer DEFAULT 0 NOT NULL,
	`total_halalas` integer NOT NULL,
	`vat_halalas` integer NOT NULL,
	`weight_kg` integer NOT NULL,
	`locale` text NOT NULL,
	`terms_version` text NOT NULL,
	`terms_accepted_at` integer NOT NULL,
	`expected_delivery_from` text,
	`expected_delivery_to` text,
	`carrier` text,
	`tracking_number` text,
	`ip_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`status_changed_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`region_id`) REFERENCES `regions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`city_id`) REFERENCES `cities`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "orders_money_chk" CHECK("orders"."subtotal_halalas" >= 0 AND "orders"."discount_halalas" >= 0 AND "orders"."shipping_halalas" >= 0 AND "orders"."cod_fee_halalas" >= 0 AND "orders"."total_halalas" >= 0 AND "orders"."vat_halalas" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_number_unique` ON `orders` (`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `orders_idempotency_key_unique` ON `orders` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `orders_status_idx` ON `orders` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `orders_phone_idx` ON `orders` (`contact_phone_e164`,`created_at`);--> statement-breakpoint
CREATE INDEX `orders_ip_idx` ON `orders` (`ip_hash`,`created_at`);--> statement-breakpoint
CREATE INDEX `orders_created_idx` ON `orders` (`created_at`);--> statement-breakpoint
CREATE TABLE `outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`payload` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`last_error` text,
	`created_at` integer NOT NULL,
	`done_at` integer
);
--> statement-breakpoint
CREATE INDEX `outbox_status_idx` ON `outbox` (`status`,`next_attempt_at`);--> statement-breakpoint
CREATE TABLE `regions` (
	`id` text PRIMARY KEY NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `shipping_rates` (
	`region_id` text PRIMARY KEY NOT NULL,
	`base_halalas` integer NOT NULL,
	`per_kg_halalas` integer DEFAULT 0 NOT NULL,
	`min_days` integer NOT NULL,
	`max_days` integer NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`region_id`) REFERENCES `regions`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "shipping_rates_chk" CHECK("shipping_rates"."base_halalas" >= 0 AND "shipping_rates"."per_kg_halalas" >= 0 AND "shipping_rates"."min_days" >= 0 AND "shipping_rates"."max_days" >= "shipping_rates"."min_days")
);
--> statement-breakpoint
CREATE TABLE `store_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by` text,
	FOREIGN KEY (`updated_by`) REFERENCES `admin_users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `tax_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`doc_type` text NOT NULL,
	`seq` integer NOT NULL,
	`uuid` text NOT NULL,
	`number` text NOT NULL,
	`order_id` text NOT NULL,
	`ref_document_id` text,
	`issued_at` integer NOT NULL,
	`seller_name` text NOT NULL,
	`seller_vat_number` text NOT NULL,
	`seller_cr` text,
	`seller_address` text,
	`buyer_name` text NOT NULL,
	`lines_json` text NOT NULL,
	`total_halalas` integer NOT NULL,
	`vat_halalas` integer NOT NULL,
	`net_halalas` integer NOT NULL,
	`qr_base64` text NOT NULL,
	`prev_hash` text NOT NULL,
	`hash` text NOT NULL,
	`issued_by` text,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tax_documents_seq_unique` ON `tax_documents` (`seq`);--> statement-breakpoint
CREATE UNIQUE INDEX `tax_documents_uuid_unique` ON `tax_documents` (`uuid`);--> statement-breakpoint
CREATE UNIQUE INDEX `tax_documents_number_unique` ON `tax_documents` (`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `tax_documents_prev_hash_unique` ON `tax_documents` (`prev_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `tax_documents_hash_unique` ON `tax_documents` (`hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `tax_documents_one_invoice_uq` ON `tax_documents` (`order_id`) WHERE doc_type = 'invoice';--> statement-breakpoint
CREATE INDEX `tax_documents_order_idx` ON `tax_documents` (`order_id`);--> statement-breakpoint
CREATE INDEX `products_newest_idx` ON `products` (`status`,`created_at`);