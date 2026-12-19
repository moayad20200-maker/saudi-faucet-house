ALTER TABLE `admin_sessions` ADD `totp_failures` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `login_attempts_email_at_idx` ON `login_attempts` (`email`,`at`);--> statement-breakpoint
-- الإيميلات القديمة كانت متخزنة نص عادي؛ دي سجلات حد محاولات بس، فبتتمسح.
DELETE FROM `login_attempts`;
