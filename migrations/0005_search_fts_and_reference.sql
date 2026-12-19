-- فهرس البحث (FTS5 + trigram): بيدوّر على أي جزء من الكلمة (3 حروف أو أكتر).
-- المحتوى بيتبني من products.search_text (نص متوحّد الحروف)، فممكن يتمسح ويتبني تاني في أي وقت
-- (ده لازم قبل الـ export، لأن D1 export العادي ما بيدعمش الجداول الافتراضية).
CREATE VIRTUAL TABLE `search_index` USING fts5(`product_id` UNINDEXED, `text_norm`, tokenize = 'trigram');
--> statement-breakpoint
-- مواصفات أساسية للخلاطات (بيانات مرجعية، مش منتجات). الإدارة تقدر تضيف وتعدّل.
INSERT INTO `spec_attributes` (`id`, `key`, `name_ar`, `name_en`, `type`, `unit`, `filterable`, `sort`) VALUES
  ('attr_material', 'material', 'الخامة', 'Material', 'enum', NULL, 1, 10),
  ('attr_cartridge', 'cartridge', 'الخرطوشة', 'Cartridge', 'enum', NULL, 1, 20),
  ('attr_mount', 'mount', 'طريقة التركيب', 'Mounting', 'enum', NULL, 1, 30),
  ('attr_holes', 'holes', 'عدد الفتحات', 'Holes', 'number', NULL, 1, 40),
  ('attr_handles', 'handles', 'عدد الأذرع', 'Handles', 'number', NULL, 1, 50),
  ('attr_spout_height', 'spout_height_mm', 'ارتفاع الماسورة', 'Spout height', 'number', 'mm', 1, 60),
  ('attr_spout_reach', 'spout_reach_mm', 'طول الماسورة', 'Spout reach', 'number', 'mm', 1, 70),
  ('attr_pull_out', 'pull_out', 'رأس قابل للسحب', 'Pull-out spray', 'bool', NULL, 1, 80),
  ('attr_connection', 'connection_size', 'مقاس التوصيل', 'Connection size', 'enum', NULL, 1, 90),
  ('attr_flow', 'flow_lpm', 'معدل التدفق', 'Flow rate', 'number', 'L/min', 0, 100);
--> statement-breakpoint
-- مرادفات البحث (بعد توحيد الحروف: ة←ه، أ/إ/آ←ا، ى←ي). الإدارة تقدر تعدّلها.
INSERT INTO `search_synonyms` (`group_id`, `term_norm`) VALUES
  ('faucet', 'خلاط'), ('faucet', 'حنفيه'), ('faucet', 'صنبور'), ('faucet', 'بطاريه'),
  ('faucet', 'mixer'), ('faucet', 'faucet'), ('faucet', 'tap'),
  ('bidet', 'شطاف'), ('bidet', 'شطافه'), ('bidet', 'bidet'), ('bidet', 'shattaf'),
  ('valve', 'محبس'), ('valve', 'valve'), ('valve', 'stopcock'),
  ('shower', 'دش'), ('shower', 'دوش'), ('shower', 'شاور'), ('shower', 'shower'),
  ('basin', 'مغسله'), ('basin', 'حوض'), ('basin', 'basin'), ('basin', 'sink'),
  ('black', 'اسود'), ('black', 'black'),
  ('gold', 'ذهبي'), ('gold', 'دهبي'), ('gold', 'gold'),
  ('chrome', 'كروم'), ('chrome', 'chrome');
