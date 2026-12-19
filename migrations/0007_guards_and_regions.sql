-- حماية على مستوى القاعدة (القرار 6): لو أي خطوة في batch الطلب كسرت القاعدة، الـ batch كله بيترجع.
-- 1) المحجوز ما يعدّيش المخزون: ده اللي بيمنع بيع قطعة مش موجودة لو طلبين جم في نفس اللحظة.
CREATE TRIGGER `variants_reserved_guard` BEFORE UPDATE OF `reserved_qty`, `stock_qty` ON `product_variants`
WHEN NEW.`reserved_qty` > NEW.`stock_qty`
BEGIN
  SELECT RAISE(ABORT, 'stock_unavailable');
END;
--> statement-breakpoint
-- 2) الكوبون ما يتستخدمش أكتر من الحد.
CREATE TRIGGER `coupons_uses_guard` BEFORE UPDATE OF `used_count` ON `coupons`
WHEN NEW.`max_uses` IS NOT NULL AND NEW.`used_count` > NEW.`max_uses`
BEGIN
  SELECT RAISE(ABORT, 'coupon_exhausted');
END;
--> statement-breakpoint
-- 3) الفواتير والإشعارات الدائنة ممنوع تتعدّل أو تتمسح بعد الإصدار (PROMPT 4.7).
CREATE TRIGGER `tax_documents_no_update` BEFORE UPDATE ON `tax_documents`
BEGIN
  SELECT RAISE(ABORT, 'tax_documents is append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `tax_documents_no_delete` BEFORE DELETE ON `tax_documents`
BEGIN
  SELECT RAISE(ABORT, 'tax_documents is append-only');
END;
--> statement-breakpoint
-- 4) سجل حالات الطلب: مين وإمتى وليه، وما يتعدّلش.
CREATE TRIGGER `order_status_history_no_update` BEFORE UPDATE ON `order_status_history`
BEGIN
  SELECT RAISE(ABORT, 'order_status_history is append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `order_status_history_no_delete` BEFORE DELETE ON `order_status_history`
BEGIN
  SELECT RAISE(ABORT, 'order_status_history is append-only');
END;
--> statement-breakpoint
-- مراجعة 1ب #18: المواصفة عن شكل تثبيت المنتج (حائطي/على السطح)، مش خدمة.
UPDATE `spec_attributes` SET `name_ar` = 'نوع التثبيت' WHERE `id` = 'attr_mount';
--> statement-breakpoint
-- مناطق المملكة الـ 13 ومدنها الرئيسية (بيانات مرجعية حقيقية، مش بيانات وهمية).
INSERT INTO `regions` (`id`, `name_ar`, `name_en`, `sort`) VALUES
  ('riyadh', 'منطقة الرياض', 'Riyadh Region', 10),
  ('makkah', 'منطقة مكة المكرمة', 'Makkah Region', 20),
  ('madinah', 'منطقة المدينة المنورة', 'Madinah Region', 30),
  ('eastern', 'المنطقة الشرقية', 'Eastern Province', 40),
  ('qassim', 'منطقة القصيم', 'Qassim Region', 50),
  ('asir', 'منطقة عسير', 'Asir Region', 60),
  ('tabuk', 'منطقة تبوك', 'Tabuk Region', 70),
  ('hail', 'منطقة حائل', 'Hail Region', 80),
  ('northern', 'منطقة الحدود الشمالية', 'Northern Borders Region', 90),
  ('jazan', 'منطقة جازان', 'Jazan Region', 100),
  ('najran', 'منطقة نجران', 'Najran Region', 110),
  ('bahah', 'منطقة الباحة', 'Al Bahah Region', 120),
  ('jawf', 'منطقة الجوف', 'Al Jawf Region', 130);
--> statement-breakpoint
INSERT INTO `cities` (`id`, `region_id`, `name_ar`, `name_en`, `sort`) VALUES
  ('riyadh', 'riyadh', 'الرياض', 'Riyadh', 10),
  ('kharj', 'riyadh', 'الخرج', 'Al Kharj', 20),
  ('diriyah', 'riyadh', 'الدرعية', 'Diriyah', 30),
  ('majmaah', 'riyadh', 'المجمعة', 'Al Majmaah', 40),
  ('zulfi', 'riyadh', 'الزلفي', 'Az Zulfi', 50),
  ('dawadmi', 'riyadh', 'الدوادمي', 'Ad Dawadimi', 60),
  ('wadi_dawasir', 'riyadh', 'وادي الدواسر', 'Wadi Ad Dawasir', 70),
  ('afif', 'riyadh', 'عفيف', 'Afif', 80),
  ('quwayiyah', 'riyadh', 'القويعية', 'Al Quwayiyah', 90),
  ('shaqra', 'riyadh', 'شقراء', 'Shaqra', 100),
  ('hotat_bani_tamim', 'riyadh', 'حوطة بني تميم', 'Hotat Bani Tamim', 110),
  ('sulayyil', 'riyadh', 'السليل', 'As Sulayyil', 120),
  ('makkah', 'makkah', 'مكة المكرمة', 'Makkah', 10),
  ('jeddah', 'makkah', 'جدة', 'Jeddah', 20),
  ('taif', 'makkah', 'الطائف', 'Taif', 30),
  ('rabigh', 'makkah', 'رابغ', 'Rabigh', 40),
  ('qunfudhah', 'makkah', 'القنفذة', 'Al Qunfudhah', 50),
  ('lith', 'makkah', 'الليث', 'Al Lith', 60),
  ('jumum', 'makkah', 'الجموم', 'Al Jumum', 70),
  ('khulais', 'makkah', 'خليص', 'Khulais', 80),
  ('madinah', 'madinah', 'المدينة المنورة', 'Madinah', 10),
  ('yanbu', 'madinah', 'ينبع', 'Yanbu', 20),
  ('alula', 'madinah', 'العلا', 'AlUla', 30),
  ('badr', 'madinah', 'بدر', 'Badr', 40),
  ('henakiyah', 'madinah', 'الحناكية', 'Al Henakiyah', 50),
  ('mahd', 'madinah', 'مهد الذهب', 'Mahd Adh Dhahab', 60),
  ('dammam', 'eastern', 'الدمام', 'Dammam', 10),
  ('khobar', 'eastern', 'الخبر', 'Khobar', 20),
  ('dhahran', 'eastern', 'الظهران', 'Dhahran', 30),
  ('ahsa', 'eastern', 'الأحساء', 'Al Ahsa', 40),
  ('qatif', 'eastern', 'القطيف', 'Qatif', 50),
  ('jubail', 'eastern', 'الجبيل', 'Jubail', 60),
  ('hafar_albatin', 'eastern', 'حفر الباطن', 'Hafar Al Batin', 70),
  ('khafji', 'eastern', 'الخفجي', 'Khafji', 80),
  ('ras_tanura', 'eastern', 'رأس تنورة', 'Ras Tanura', 90),
  ('abqaiq', 'eastern', 'بقيق', 'Abqaiq', 100),
  ('nairyah', 'eastern', 'النعيرية', 'An Nairyah', 110),
  ('buraydah', 'qassim', 'بريدة', 'Buraydah', 10),
  ('unaizah', 'qassim', 'عنيزة', 'Unaizah', 20),
  ('rass', 'qassim', 'الرس', 'Ar Rass', 30),
  ('mithnab', 'qassim', 'المذنب', 'Al Mithnab', 40),
  ('bukayriyah', 'qassim', 'البكيرية', 'Al Bukayriyah', 50),
  ('badayea', 'qassim', 'البدائع', 'Al Badayea', 60),
  ('abha', 'asir', 'أبها', 'Abha', 10),
  ('khamis_mushait', 'asir', 'خميس مشيط', 'Khamis Mushait', 20),
  ('bisha', 'asir', 'بيشة', 'Bisha', 30),
  ('muhayil', 'asir', 'محايل عسير', 'Muhayil Asir', 40),
  ('namas', 'asir', 'النماص', 'An Namas', 50),
  ('sarat_abidah', 'asir', 'سراة عبيدة', 'Sarat Abidah', 60),
  ('tabuk', 'tabuk', 'تبوك', 'Tabuk', 10),
  ('tayma', 'tabuk', 'تيماء', 'Tayma', 20),
  ('duba', 'tabuk', 'ضباء', 'Duba', 30),
  ('wajh', 'tabuk', 'الوجه', 'Al Wajh', 40),
  ('umluj', 'tabuk', 'أملج', 'Umluj', 50),
  ('haql', 'tabuk', 'حقل', 'Haql', 60),
  ('hail', 'hail', 'حائل', 'Hail', 10),
  ('baqaa', 'hail', 'بقعاء', 'Baqaa', 20),
  ('ghazalah', 'hail', 'الغزالة', 'Al Ghazalah', 30),
  ('arar', 'northern', 'عرعر', 'Arar', 10),
  ('rafha', 'northern', 'رفحاء', 'Rafha', 20),
  ('turaif', 'northern', 'طريف', 'Turaif', 30),
  ('jazan', 'jazan', 'جازان', 'Jazan', 10),
  ('sabya', 'jazan', 'صبيا', 'Sabya', 20),
  ('abu_arish', 'jazan', 'أبو عريش', 'Abu Arish', 30),
  ('samtah', 'jazan', 'صامطة', 'Samtah', 40),
  ('baish', 'jazan', 'بيش', 'Baish', 50),
  ('najran', 'najran', 'نجران', 'Najran', 10),
  ('sharurah', 'najran', 'شرورة', 'Sharurah', 20),
  ('hubuna', 'najran', 'حبونا', 'Hubuna', 30),
  ('bahah', 'bahah', 'الباحة', 'Al Bahah', 10),
  ('baljurashi', 'bahah', 'بلجرشي', 'Baljurashi', 20),
  ('mikhwah', 'bahah', 'المخواة', 'Al Mikhwah', 30),
  ('sakaka', 'jawf', 'سكاكا', 'Sakaka', 10),
  ('dumat_aljandal', 'jawf', 'دومة الجندل', 'Dumat Al Jandal', 20),
  ('qurayyat', 'jawf', 'القريات', 'Al Qurayyat', 30);
