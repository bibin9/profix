// Arabic for round 8, older screens (Page not found, menus, lists, Company Profile, Users & Roles, forms, Home and panels).
// English strings are the keys, as in i18n.ts.
export const OLDER_AR: Record<string, string> = {
  // 1. Page not found
  'Find a screen by its name': 'ابحث عن شاشة باسمها',
  'e.g. items, invoices, VAT': 'مثلاً: الأصناف، الفواتير، الضريبة',
  'Screens that match': 'الشاشات المطابقة',
  'Did you mean one of these?': 'هل تقصد إحدى هذه الشاشات؟',
  'No screen is close to this address. Type a name above.': 'لا توجد شاشة قريبة من هذا العنوان. اكتب اسماً في الأعلى.',
  // 2. menus
  'Every master list on one page, by area.': 'كل قوائم البيانات الأساسية في صفحة واحدة، حسب المجال.',
  'Every entry screen on one page, by area.': 'كل شاشات الإدخال في صفحة واحدة، حسب المجال.',
  // 4. invoice: a line at a price of 0
  'Post with a price of 0?': 'هل تريد الترحيل بسعر 0؟',
  'Check the price': 'راجع السعر',
  'Free items are allowed. Check the price if this is a mistake.': 'الأصناف المجانية مسموحة. راجع السعر إن كان هذا خطأً.',
  // 5. Company Profile
  'On this page': 'في هذه الصفحة',
  'Example only: this demo shows amounts in {cc} and VAT at {pct}%. It is not a setting. VAT returns, corporate tax and post-dated cheques are under Finance.': 'مثال فقط: يعرض هذا العرض التجريبي المبالغ بعملة {cc} وضريبة القيمة المضافة بنسبة {pct}%. هذا ليس إعداداً. إقرارات الضريبة وضريبة الشركات والشيكات الآجلة في قسم المالية.',
  'The grey lines in the box are only an example. Type your own bank details.': 'الأسطر الرمادية في المربع مثال فقط. اكتب بيانات بنكك.',
  // 6. Users & Roles
  '{name}: {on} of {of} permissions': '{name}: {on} من {of} صلاحية',
  '{on} of {of}': '{on} من {of}',
  'Not in use': 'غير مستخدم',
  'Not in use: no user has this role yet.': 'غير مستخدم: لا يوجد مستخدم بهذا الدور بعد.',
  'Purchase and stock': 'المشتريات والمخزون',
  'Money, people and projects': 'المال والموظفون والمشاريع',
  'Reports and settings': 'التقارير والإعدادات',
  'Other': 'أخرى',
  // 7. bill and quotation forms
  "Optional: a scan of the supplier's invoice with the number above, or a signed delivery note. Uploaded when you save.": 'اختياري: صورة فاتورة المورّد التي رقمها أعلاه، أو إشعار تسليم موقّع. يُرفع عند الحفظ.',
  "The number printed on the supplier's own invoice": 'الرقم المطبوع على فاتورة المورّد نفسها',
  'Not tagged until you pick the customer.': 'غير محدد حتى تختار العميل.',
  "{name}, the customer's salesman": '{name}، مندوب مبيعات العميل',
  'Not tagged: the customer has no salesman.': 'غير محدد: ليس للعميل مندوب مبيعات.',
}

/** Arabic count forms (one, two, 3 to 10, 11 and up) for the nouns the list counts use (round 8: "1 records"). */
export const OLDER_COUNT_AR: Record<string, { one: string; two: string; few: string; many: string }> = {
  screen: { one: 'شاشة واحدة', two: 'شاشتان', few: '{n} شاشات', many: '{n} شاشة' },
  rate: { one: 'سعر واحد', two: 'سعران', few: '{n} أسعار', many: '{n} سعراً' },
  entry: { one: 'إدخال واحد', two: 'إدخالان', few: '{n} إدخالات', many: '{n} إدخالاً' },
  lead: { one: 'عميل محتمل واحد', two: 'عميلان محتملان', few: '{n} عملاء محتملين', many: '{n} عميلاً محتملاً' },
  activity: { one: 'نشاط واحد', two: 'نشاطان', few: '{n} أنشطة', many: '{n} نشاطاً' },
  list: { one: 'قائمة واحدة', two: 'قائمتان', few: '{n} قوائم', many: '{n} قائمة' },
  document: { one: 'مستند واحد', two: 'مستندان', few: '{n} مستندات', many: '{n} مستنداً' },
  person: { one: 'شخص واحد', two: 'شخصان', few: '{n} أشخاص', many: '{n} شخصاً' },
  request: { one: 'طلب واحد', two: 'طلبان', few: '{n} طلبات', many: '{n} طلباً' },
  receipt: { one: 'سند قبض واحد', two: 'سندا قبض', few: '{n} سندات قبض', many: '{n} سند قبض' },
  payment: { one: 'دفعة واحدة', two: 'دفعتان', few: '{n} دفعات', many: '{n} دفعة' },
}
