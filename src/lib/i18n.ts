/** Light-weight UI translation. English strings are the keys; anything not listed stays in English. */
export type Lang = 'en' | 'ar'
let current: Lang = 'en'
export const getLang = () => current

export function setLang(l: Lang) {
  current = l
  if (typeof document !== 'undefined') {
    document.documentElement.lang = l
    document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr'
  }
}

export const AR: Record<string, string> = {
  // modules, pages, groups
  'Back to the start screen': 'العودة إلى شاشة البداية', More: 'المزيد', Fewer: 'أقل', 'Client Demo': 'عرض العميل',
  'PROfix Assist (AI)': 'مساعد PROfix (ذكاء اصطناعي)', 'All Reports': 'كل التقارير', 'Report Builder': 'منشئ التقارير', 'Inventory Home': 'الرئيسية - المخزون', 'Stock Entries': 'قيود المخزون', 'Stock Count': 'جرد المخزون', 'Batches & Expiry': 'الدفعات والصلاحية', 'Serial Numbers': 'الأرقام التسلسلية', 'Item Variants': 'متغيرات الأصناف', 'Quality Inspections': 'فحوص الجودة', 'Procurement Home': 'الرئيسية - المشتريات', 'Material Requests': 'طلبات المواد', 'Supplier Quotes': 'عروض الموردين', 'Purchase Returns': 'مرتجعات المشتريات', 'Landed Costs': 'تكاليف الشحن والتخليص', 'Supplier Scorecards': 'تقييم الموردين', 'Sales Home': 'الرئيسية - المبيعات', 'Point of Sale': 'نقطة البيع', 'Sales Returns': 'مرتجعات المبيعات', 'Price Lists': 'قوائم الأسعار', 'Customer Portal': 'بوابة العملاء', 'Finance Home': 'الرئيسية - المالية', 'Post-Dated Cheques': 'الشيكات المؤجلة', 'Payment Reminders': 'تذكيرات الدفع', 'Sales Commissions': 'عمولات المبيعات', 'Pick Lists': 'قوائم التجهيز', 'Subcontracting': 'التصنيع لدى الغير', 'Contacts': 'جهات الاتصال', 'Campaigns': 'الحملات التسويقية', 'Recruitment': 'التوظيف', 'Supplier Advances': 'دفعات مقدمة للموردين', 'Payment Terms': 'شروط الدفع', 'Check-in': 'تسجيل الحضور', 'Appraisals': 'تقييم الأداء', 'Statements of Account': 'كشوف الحساب', 'VAT Return (VAT 201)': 'إقرار ضريبة القيمة المضافة (VAT 201)', 'Corporate Tax': 'ضريبة الشركات', 'Opening Balances': 'الأرصدة الافتتاحية', 'Cash Flow': 'التدفق النقدي', 'P&L by Cost Centre': 'الأرباح حسب مركز التكلفة', 'Group Companies': 'شركات المجموعة', 'Budget vs Actual': 'الموازنة مقابل الفعلي', 'Fixed Assets': 'الأصول الثابتة', 'Period Close': 'إقفال الفترة', 'Currencies & Rates': 'العملات والأسعار', 'Exchange Revaluation': 'إعادة تقييم العملات', 'CRM Home': 'الرئيسية - العملاء', 'HR Home': 'الرئيسية - الموارد البشرية', 'Expense Claims': 'مطالبات المصروفات', 'Shift Roster': 'جدول المناوبات', 'Manufacturing': 'التصنيع', 'Manufacturing Home': 'الرئيسية - التصنيع', 'Bills of Materials': 'قوائم المواد', 'Work Orders': 'أوامر العمل', 'Production Plan': 'خطة الإنتاج', 'Projects': 'المشاريع', 'Projects Home': 'الرئيسية - المشاريع', 'Estimates & BOQ': 'التقديرات وجداول الكميات', 'Tasks': 'المهام', 'Timesheets': 'سجلات الوقت', 'Service Calls': 'طلبات الخدمة', 'Custom Fields': 'حقول مخصصة', 'Workflows': 'سير العمل', 'API & Webhooks': 'الواجهة البرمجية', 'Country & Compliance': 'الدولة والامتثال', 'Material Request': 'طلب مواد', 'Edit menu': 'تعديل القائمة', 'New sales order': 'أمر بيع جديد', 'Report view': 'عرض كتقرير', 'Net value': 'القيمة الصافية', 'Ship from': 'الشحن من', 'Order': 'الطلب', 'Draft': 'مسودة', 'Confirmed': 'مؤكد', 'Partly delivered': 'تسليم جزئي', 'On credit hold': 'موقوف ائتمانياً', 'Unpaid': 'غير مدفوع', 'Overdue': 'متأخر', 'Partly paid': 'مدفوع جزئياً', 'Cancelled': 'ملغى', 'Pending': 'قيد الانتظار', 'Approved': 'معتمد', 'Rejected': 'مرفوض', 'Received': 'مستلم', 'Closed': 'مغلق', 'Completed': 'مكتمل', 'In progress': 'قيد التنفيذ', 'All': 'الكل',
  Reports: 'التقارير', Inventory: 'المخزون', Procurement: 'المشتريات', Sales: 'المبيعات', Finance: 'المالية', CRM: 'العملاء',
  Branches: 'الفروع', Settings: 'الإعدادات', Masters: 'البيانات الأساسية', 'Units of Measure': 'وحدات القياس', 'Item Categories': 'فئات الأصناف', Departments: 'الأقسام', 'All Masters': 'كل البيانات الأساسية', Insights: 'الرؤى', Operations: 'العمليات', 'Finance & Relationships': 'المالية والعلاقات', Setup: 'الإعداد',
  'Company Insights': 'رؤى الشركة', Dashboard: 'لوحة المعلومات', 'Stock on Hand & Valuation': 'المخزون المتوفر والتقييم',
  'Stock Movement Ledger': 'سجل حركة المخزون', 'Stock in Transit': 'مخزون قيد النقل', 'Low Stock': 'مخزون منخفض',
  'Procurement Status': 'حالة المشتريات', 'Receivables Ageing': 'أعمار الذمم المدينة', 'Stock Ageing': 'أعمار المخزون',
  'Sales & Gross Margin': 'المبيعات وهامش الربح', Items: 'الأصناف', 'Stock by Location': 'المخزون حسب الموقع', Transfers: 'التحويلات',
  'Purchase Orders': 'أوامر الشراء', 'Goods Receipts': 'استلام البضائع', 'Sales Orders': 'أوامر البيع', Invoices: 'الفواتير',
  Display: 'العرض', 'Dark mode': 'الوضع الداكن', 'Light mode': 'الوضع الفاتح', 'Supplier Quotes (RFQ)': 'عروض الموردين', 'Goods Receipts (GRN)': 'استلام البضائع', 'Letters of Credit (LC) & Trust Receipts': 'الاعتمادات المستندية وإيصالات الأمانة', 'Post-Dated Cheques (PDC)': 'الشيكات المؤجلة', 'Profit & Loss by Cost Centre': 'الأرباح حسب مركز التكلفة', 'Spread Prepaid Costs (Amortization)': 'توزيع المصروفات المدفوعة مقدماً', 'Currency Gain or Loss (Revaluation)': 'إعادة تقييم العملات', 'Bills of Materials (BOM)': 'قوائم المواد', 'Estimates & Bills of Quantities (BOQ)': 'التقديرات وجداول الكميات', 'Units of Measure (UOM)': 'وحدات القياس', 'Letter of Credit (LC)': 'اعتماد مستندي', 'Spread a Prepaid Cost (Amortization)': 'توزيع مصروف مدفوع مقدماً', 'Estimate / Bill of Quantities (BOQ)': 'تقدير / جدول كميات', 'Post-Dated Cheque (PDC)': 'شيك مؤجل',
  'Chart of Accounts': 'دليل الحسابات', 'Journal (illustrative)': 'دفتر اليومية (توضيحي)', 'Customer Balances': 'أرصدة العملاء',
  'Sales Pipeline': 'مسار المبيعات', Customers: 'العملاء', Suppliers: 'الموردون', 'Branches & Warehouses': 'الفروع والمستودعات',
  'Company Profile': 'ملف الشركة', 'Users & Roles': 'المستخدمون والأدوار', Navigation: 'التنقل', 'Sample Data': 'بيانات تجريبية',
  'Movement Ledger': 'سجل الحركة', People: 'الموظفون', 'HR & Payroll': 'الموارد البشرية والرواتب', Employees: 'الموظفون', 'Visas & Documents': 'التأشيرات والمستندات',
  Attendance: 'الحضور', Leave: 'الإجازات', Payroll: 'الرواتب', 'End of Service': 'مكافأة نهاية الخدمة', 'Profit & Loss': 'الأرباح والخسائر', 'Balance Sheet': 'الميزانية العمومية',
  'Trial Balance': 'ميزان المراجعة', 'General Ledger': 'دفتر الأستاذ العام', 'Journal Entries': 'قيود اليومية', 'Purchase Bills': 'فواتير المشتريات', 'Supplier Payments': 'مدفوعات الموردين',
  'Customer Receipts': 'مقبوضات العملاء', 'Bank & Cash': 'البنك والنقدية', 'VAT Summary': 'ملخص ضريبة القيمة المضافة', 'HR Dashboard': 'لوحة الموارد البشرية',
  Headcount: 'عدد الموظفين', 'Monthly payroll': 'الرواتب الشهرية', 'Documents expiring': 'مستندات قاربت على الانتهاء', 'On leave today': 'في إجازة اليوم', 'Cash and bank': 'النقد والبنك', 'Net profit': 'صافي الربح',
  // top bar and menus
  Company: 'الشركة', Branch: 'الفرع', Warehouse: 'المستودع', 'All branches': 'كل الفروع', 'All warehouses': 'كل المستودعات', 'Set up your first branch': 'أنشئ أول فرع', 'No branch yet': 'لا يوجد فرع بعد', 'Add a warehouse': 'أضف مستودعاً',
  'Search SKU, barcode, customer, PO, transfer…': 'ابحث عن صنف، باركود، عميل، أمر شراء، تحويل…', 'Search items, barcodes, customers, orders…': 'ابحث عن صنف، باركود، عميل، طلب…',
  'Quick Create': 'إنشاء سريع', 'Quick Actions': 'إجراءات سريعة', 'Quick Actions: every screen in one place (Alt+Q)': 'إجراءات سريعة: كل الشاشات في مكان واحد (Alt+Q)', Favourites: 'المفضلة', 'Reports & Dashboards': 'التقارير ولوحات المتابعة', 'Find a screen': 'ابحث عن شاشة', 'Find a screen: invoice, VAT, payroll…': 'ابحث عن شاشة: فاتورة، ضريبة، رواتب…', 'No screen matches': 'لا توجد شاشة مطابقة', 'Tap the star next to any screen to keep it here.': 'اضغط النجمة بجانب أي شاشة لإبقائها هنا.', 'Add to favourites': 'إضافة إلى المفضلة', 'Remove from favourites': 'إزالة من المفضلة', 'Alt+Q opens and closes this panel. Esc closes it.': 'Alt+Q يفتح هذه اللوحة ويغلقها. Esc يغلقها.', Present: 'عرض', 'Exit presenting': 'إنهاء العرض', 'Demo checklist': 'قائمة العرض',
  'Switch user (demo)': 'تبديل المستخدم (تجريبي)', 'Use left menu': 'استخدام القائمة الجانبية', 'Use top menu': 'استخدام القائمة العلوية',
  'Company profile and theme…': 'ملف الشركة والمظهر…', 'Users & roles…': 'المستخدمون والأدوار…', 'Take the product tour': 'جولة تعريفية',
  'Sign out': 'تسجيل الخروج', 'Compact tables': 'جداول مضغوطة', 'Comfortable tables': 'جداول مريحة', Notifications: 'التنبيهات',
  'Mark all as read': 'تحديد الكل كمقروء', 'No alerts right now.': 'لا توجد تنبيهات حالياً.', Menu: 'القائمة', Home: 'الرئيسية', Stock: 'المخزون', Scan: 'مسح',
  'Stock Transfer': 'تحويل مخزون', 'Purchase Order': 'أمر شراء', 'Sales Order': 'أمر بيع', 'Pipeline Deal': 'صفقة', Item: 'صنف', Customer: 'عميل', Supplier: 'مورد',
  // dashboards
  'Good morning': 'صباح الخير', 'Good afternoon': 'مساء الخير', 'Good evening': 'مساء الخير',
  'Finance Dashboard': 'لوحة المالية', 'Sales Dashboard': 'لوحة المبيعات', 'Operations Dashboard': 'لوحة العمليات',
  'Sales, last 30 days': 'المبيعات، آخر 30 يوماً', 'Gross margin': 'هامش الربح', 'Overdue receivables': 'ذمم مدينة متأخرة',
  'Payables due in 14 days': 'مستحقات خلال 14 يوماً', 'Inventory value': 'قيمة المخزون', 'Low-stock SKUs': 'أصناف منخفضة المخزون', 'Items low on stock': 'أصناف منخفضة المخزون',
  'Stock in transit': 'مخزون قيد النقل', 'Open pipeline': 'المسار المفتوح', 'Weighted forecast': 'التوقع المرجّح', 'Won, last 30 days': 'الصفقات الرابحة، آخر 30 يوماً',
  'Open sales orders': 'أوامر بيع مفتوحة', 'Orders to deliver': 'أوامر للتسليم', Receivables: 'الذمم المدينة', Payables: 'الذمم الدائنة',
  'POs to receive': 'أوامر شراء للاستلام', 'Stock value': 'قيمة المخزون',
  'Highlights': 'أبرز النقاط', 'Risks to watch': 'مخاطر للمتابعة', 'Sales and gross profit': 'المبيعات وإجمالي الربح', Pipeline: 'المسار',
  'Inventory health': 'صحة المخزون', 'Quote to cash': 'من العرض إلى التحصيل', 'Sales funnel': 'قمع المبيعات', 'Enquiry funnel': 'قمع الاستفسارات', 'Your figures': 'أرقامك', 'direct quotations are not counted here': 'عروض الأسعار المباشرة غير محسوبة هنا', 'What needs you today, and your daily screens': 'ما يحتاجك اليوم، وشاشاتك اليومية', 'the whole company on one page': 'الشركة كلها في صفحة واحدة', 'Enquiries': 'الاستفسارات',
  'received in period': 'المستلمة في الفترة', 'of': 'من', 'Enquiry to order conversion': 'التحويل من استفسار إلى طلب', 'counter sales without an enquiry are not included': 'لا تشمل مبيعات الكاونتر بدون استفسار',
  'Enquiry to cash · click a stage to open it': 'من الاستفسار إلى التحصيل · انقر على مرحلة لفتحها', 'enquiries received, followed to quotation, order, invoice and payment': 'الاستفسارات المستلمة حتى العرض والطلب والفاتورة والدفع',
  'Quotations': 'عروض الأسعار', Approvals: 'الموافقات', 'Audit Log': 'سجل التدقيق', History: 'السجل', Enquiry: 'استفسار', 'New enquiry': 'استفسار جديد', 'Branch performance': 'أداء الفروع', 'Branch comparison': 'مقارنة الفروع',
  'Stock movement trend': 'اتجاه حركة المخزون', 'Needs attention': 'يحتاج إلى متابعة', 'Receivables aging': 'أعمار الذمم', 'Margin by category': 'الهامش حسب الفئة',
  'Collections to chase': 'تحصيلات للمتابعة', 'Pipeline by stage': 'المسار حسب المرحلة', 'Top customers': 'أهم العملاء', 'Follow up': 'للمتابعة',
  Quoted: 'عرض سعر', Won: 'رابحة', Ordered: 'طلب', Delivered: 'تم التسليم', Invoiced: 'تمت الفوترة', Paid: 'مدفوع',
  'Last 30 days': 'آخر 30 يوماً', 'Last 90 days': 'آخر 90 يوماً', 'Year to date': 'منذ بداية السنة',
  // tables and common
  SKU: 'رمز الصنف', 'Item name': 'اسم الصنف', Barcode: 'الباركود', Unit: 'الوحدة', Category: 'الفئة', 'Stock group': 'مجموعة المخزون',
  'Avg cost': 'متوسط التكلفة', 'List price': 'سعر القائمة', 'Reorder level': 'حد إعادة الطلب', 'On hand (scope)': 'المتوفر (النطاق)', 'On hand (all)': 'المتوفر (الكل)',
  Transfer: 'تحويل', Created: 'تاريخ الإنشاء', From: 'من', To: 'إلى', Lines: 'البنود', Status: 'الحالة', Date: 'التاريخ', Total: 'الإجمالي',
  'New item': 'صنف جديد', 'Filter this list…': 'تصفية هذه القائمة…', 'Scan barcode…': 'امسح الباركود…', records: 'سجل', Open: 'فتح',
  'Edit': 'تعديل', Save: 'حفظ', Cancel: 'إلغاء', Close: 'إغلاق', 'Export CSV': 'تصدير CSV', Export: 'تصدير', Print: 'طباعة', 'Save view': 'حفظ العرض',
  'No access': 'لا توجد صلاحية', 'Page not found': 'الصفحة غير موجودة',
  // sign-in and tour
  'Sign in': 'تسجيل الدخول', 'Welcome back': 'مرحباً بعودتك', 'Choose a demo account to continue': 'اختر حساباً تجريبياً للمتابعة',
  'Trading, stock and finance for UAE distributors': 'التجارة والمخزون والمالية للموزعين في الإمارات',
  Next: 'التالي', Back: 'السابق', 'Skip tour': 'تخطي الجولة', Done: 'تم', 'Start the tour': 'ابدأ الجولة',
  // recently opened records
  Recent: 'الأخيرة', 'Recently opened': 'فُتحت مؤخراً', Clear: 'مسح', at: 'الساعة', 'Records you open will show here.': 'ستظهر هنا السجلات التي تفتحها.', 'Sales invoice': 'فاتورة مبيعات', 'Sales order': 'أمر بيع', Quotation: 'عرض سعر', 'Purchase order': 'أمر شراء', 'Purchase bill': 'فاتورة مشتريات', 'Customer receipt': 'سند قبض', 'Supplier payment': 'سند صرف', 'Stock transfer': 'تحويل مخزون', 'Sales return': 'مرتجع مبيعات', 'Purchase return': 'مرتجع مشتريات', 'Journal entry': 'قيد يومية', Employee: 'موظف',
  // finance screens and shared controls (UAT review F16)
  Transactions: 'المعاملات', 'Done editing menu': 'إنهاء تعديل القائمة', hidden: 'مخفية',
  'Every posting to one account with a running balance (debit positive).': 'كل القيود على حساب واحد مع الرصيد الجاري (المدين موجب).',
  Account: 'الحساب', Period: 'الفترة', 'This month': 'هذا الشهر', 'Last month': 'الشهر الماضي', 'Quarter to date': 'الربع حتى تاريخه', 'Last 12 months': 'آخر 12 شهراً', Custom: 'مخصص',
  Opening: 'الرصيد الافتتاحي', Debits: 'المدين', Credits: 'الدائن', Closing: 'الرصيد الختامي', Debit: 'مدين', Credit: 'دائن', Balance: 'الرصيد', Document: 'المستند', Reference: 'المرجع', Description: 'البيان',
  Asset: 'أصول', Liability: 'خصوم', Equity: 'حقوق الملكية', Income: 'إيرادات', Expense: 'مصروفات', 'As of': 'كما في',
  // ledger date ranges and dimensions (UAT retest 8 Dec, R03)
  'All dates': 'كل التواريخ', Today: 'اليوم', 'This week': 'هذا الأسبوع', 'This quarter': 'هذا الربع', 'This year': 'هذه السنة', 'Date range': 'نطاق التاريخ', 'Cost centre': 'مركز التكلفة',
  // type-to-search in every dropdown
  'Type to search…': 'اكتب للبحث…', 'No match for': 'لا توجد نتيجة لـ', 'Search the list': 'ابحث في القائمة',
  'No postings to this account in the period.': 'لا توجد قيود على هذا الحساب في هذه الفترة.', 'No records match these filters.': 'لا توجد سجلات تطابق عوامل التصفية.',
}

export function t(s: string): string {
  return current === 'ar' ? AR[s] ?? s : s
}
/** Translate only when the whole child is a plain string. */
export function tn<T>(v: T): T | string { return typeof v === 'string' ? t(v) : v }
