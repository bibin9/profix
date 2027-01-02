/** Light-weight UI translation. English strings are the keys; anything not listed stays in English. */
import { MORE_AR } from './i18n-more'
import { ACCOUNT_AR, COUNT_AR, MEMO_AR, SCREENS_AR } from './i18n-screens'
import { PICTURES_AR } from './i18n-pictures'
import { PARTY_NEW_AR } from './i18n-party-new'
import { PAPER_AR } from './i18n-paper'
import { DOCS_AR } from './i18n-docs'
import { FLOW_AR } from './i18n-flow'
import { BRD_AR } from './i18n-brd'
import { STOCKSTATUS_AR } from './i18n-stockstatus'
import { PREVIEW_AR } from './i18n-preview'
import { WINDOW_AR } from './i18n-window'
import { ITEMSEARCH_AR } from './i18n-itemsearch'
import { DECLINE_AR } from './i18n-decline'
import { EMAIL_AR } from './i18n-email'
import { TRANSFER_AR } from './i18n-transfer'
import { LANDED_AR } from './i18n-landed'
import { INSIGHT_AR } from './i18n-insight'
import { CPRICES_AR } from './i18n-cprices'
import { CHAINDEL_AR } from './i18n-chaindel'
import { EINVSEND_AR } from './i18n-einvsend'
import { EINVPROVIDER_AR } from './i18n-einvprovider'
import { MULTIADD_AR } from './i18n-multiadd'
import { CATREPORTS_AR } from './i18n-catreports'
import { SELECTION_AR } from './i18n-selection'
import { REPORTS_AR } from './i18n-reports'
import { R8_AR, R8_COUNT_AR } from './i18n-r8'
import { OLDER_AR, OLDER_COUNT_AR } from './i18n-older'
import { DEC16_AR } from './i18n-16dec'
import { GRID_AR } from './i18n-grid'
import { R9A_AR, R9A_COUNT_AR, R9A_ROLE_AR } from './i18n-r9a'
import { R10_AR, R10_COUNT_AR } from './i18n-r10'
import { R11_AR } from './i18n-r11'
import { R12_AR } from './i18n-r12'
import { MOBILE_AR } from './i18n-mobile'
import { R13_AR } from './i18n-r13'
import { R14_AR, R15_AR } from './i18n-r14'
import { AUDIT_AR } from './i18n-audit'
import { DN_AR } from './i18n-dn'
import { DEC22_AR } from './i18n-dec22'
import { DEC23_AR } from './i18n-dec23'
import { DEC26_AR } from './i18n-dec26'
import { DEC28_AR, DEC28_COUNT_AR } from './i18n-dec28'
import { DEC29_AR } from './i18n-dec29'
import { DEC30_AR } from './i18n-dec30'
import { TALLY_AR } from './i18n-tally'
import { DEC31_AR, DEC31_COUNT_AR } from './i18n-dec31'
import { JAN1_AR } from './i18n-jan1'
import { UAT31_AR, UAT31_COUNT_AR } from './i18n-uat31'
import { TEMPLATES_AR } from './i18n-templates'
import { CASH_SALE_AR } from './i18n-cash-sale'
import { COMMISSION_AR } from './i18n-commission'
import { FREEZE_AR } from './i18n-freeze'
import { EXPLORER_AR } from './i18n-explorer'
import { UAT26_AR } from './i18n-uat26'
import { FORMS26_AR } from './i18n-forms26'
import { DEC24_AR } from './i18n-dec24'
import { DEC25_AR } from './i18n-dec25'
import { EXPIRY_AR } from './i18n-expiry'
import { HELP_ASK_AR } from './i18n-help-ask'
import { COPY_AR } from './i18n-copy'
import { NOTES_AR } from './i18n-notes'
import { HOMETABS_AR, HOMETABS_COUNT_AR } from './i18n-hometabs'
import { DRAFTS_AR } from './i18n-drafts'
import { STUDIO_AR } from './i18n-studio'
import { SETUP_AR, SETUP_COUNT_AR } from './i18n-setup'
import { CRM_AR } from './i18n-crm'
import { READ_BILL_AR } from './i18n-readbill'
import { CLASSIC_AR } from './i18n-classic'
import { CASHVAT_AR } from './i18n-cashvat'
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
  'PROfixs Assist (AI)': 'مساعد PROfixs (ذكاء اصطناعي)', 'All Reports': 'كل التقارير', 'Report Builder': 'منشئ التقارير', 'Inventory Home': 'الرئيسية - المخزون', 'Stock Entries': 'قيود المخزون', 'Stock Count': 'جرد المخزون', 'Batches & Expiry': 'الدفعات والصلاحية', 'Serial Numbers': 'الأرقام التسلسلية', 'Item Variants': 'متغيرات الأصناف', 'Quality Inspections': 'فحوص الجودة', 'Procurement Home': 'الرئيسية - المشتريات', 'Purchase Home': 'الرئيسية - المشتريات', 'Material Requests': 'طلبات المواد', 'Supplier Quotes': 'عروض الموردين', 'Purchase Returns': 'مرتجعات المشتريات', 'Landed Costs': 'تكاليف الشحن والتخليص', 'Supplier Scorecards': 'تقييم الموردين', 'Sales Home': 'الرئيسية - المبيعات', 'Point of Sale': 'نقطة البيع', 'Sales Returns': 'مرتجعات المبيعات', 'Price Lists': 'قوائم الأسعار', 'Customer Portal': 'بوابة العملاء', 'Finance Home': 'الرئيسية - المالية', 'Post-Dated Cheques': 'الشيكات المؤجلة', 'Payment Reminders': 'تذكيرات الدفع', 'Sales Commissions': 'عمولات المبيعات', 'Pick Lists': 'قوائم التجهيز', 'Subcontracting': 'التصنيع لدى الغير', 'Contacts': 'جهات الاتصال', 'Campaigns': 'الحملات التسويقية', 'Recruitment': 'التوظيف', 'Supplier Advances': 'دفعات مقدمة للموردين', 'Payment Terms': 'شروط الدفع', 'Check-in': 'تسجيل الحضور', 'Appraisals': 'تقييم الأداء', 'Statements of Account': 'كشوف الحساب', 'VAT Return (VAT 201)': 'إقرار ضريبة القيمة المضافة (VAT 201)', 'Corporate Tax': 'ضريبة الشركات', 'Opening Balances': 'الأرصدة الافتتاحية', 'Cash Flow': 'التدفق النقدي', 'P&L by Cost Centre': 'الأرباح حسب مركز التكلفة', 'Group Companies': 'شركات المجموعة', 'Budget vs Actual': 'الموازنة مقابل الفعلي', 'Fixed Assets': 'الأصول الثابتة', 'Period Close': 'إقفال الفترة', 'Currencies & Rates': 'العملات والأسعار', 'Exchange Revaluation': 'إعادة تقييم العملات', 'CRM Home': 'الرئيسية - العملاء', 'HR Home': 'الرئيسية - الموارد البشرية', 'Expense Claims': 'مطالبات المصروفات', 'Shift Roster': 'جدول المناوبات', 'Manufacturing': 'التصنيع', 'Manufacturing Home': 'الرئيسية - التصنيع', 'Bills of Materials': 'قوائم المواد', 'Work Orders': 'أوامر العمل', 'Production Plan': 'خطة الإنتاج', 'Projects': 'المشاريع', 'Projects Home': 'الرئيسية - المشاريع', 'Estimates & BOQ': 'التقديرات وجداول الكميات', 'Tasks': 'المهام', 'Timesheets': 'سجلات الوقت', 'Service Calls': 'طلبات الخدمة', 'Custom Fields': 'حقول مخصصة', 'Workflows': 'سير العمل', 'API & Webhooks': 'الواجهة البرمجية', 'Country & Compliance': 'الدولة والامتثال', 'Material Request': 'طلب مواد', 'Edit menu': 'تعديل القائمة', 'New sales order': 'أمر بيع جديد', 'Report view': 'عرض كتقرير', 'Net value': 'القيمة الصافية', 'Ship from': 'الشحن من', 'Order': 'الطلب', 'Draft': 'مسودة', 'Confirmed': 'مؤكد', 'Partly delivered': 'تسليم جزئي', 'On credit hold': 'موقوف ائتمانياً', 'Unpaid': 'غير مدفوع', 'Overdue': 'متأخر', 'Partly paid': 'مدفوع جزئياً', 'Cancelled': 'ملغى', 'Pending': 'قيد الانتظار', 'Approved': 'معتمد', 'Rejected': 'مرفوض', 'Received': 'مستلم', 'Closed': 'مغلق', 'Completed': 'مكتمل', 'In progress': 'قيد التنفيذ', 'All': 'الكل',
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
  Quoted: 'عرض سعر', Won: 'رابحة', Ordered: 'المطلوب', Delivered: 'تم التسليم', Invoiced: 'تمت الفوترة', Paid: 'مدفوع',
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
  Recent: 'الأخيرة', 'Recently opened': 'فُتحت مؤخراً', Clear: 'مسح', at: 'الساعة', 'Records you open will show here.': 'ستظهر هنا السجلات التي تفتحها.', 'Sales invoice': 'فاتورة مبيعات', 'Sales order': 'أمر بيع', Quotation: 'عرض سعر', 'Purchase order': 'أمر شراء', 'Purchase bill': 'فاتورة مشتريات', 'Customer receipt': 'سند قبض', 'Supplier payment': 'سند صرف', 'Stock transfer': 'تحويل مخزون', 'Sales return': 'مرتجع مبيعات', 'Purchase return': 'مرتجع مشتريات', 'Journal entry': 'قيد يومية', Employee: 'موظف', 'Request for quotation': 'طلب عرض أسعار', 'Return request': 'طلب إرجاع', 'Landed cost': 'تكلفة الوصول', 'Expense claim': 'مطالبة مصروفات', 'Payroll run': 'دورة الرواتب', Payslip: 'قسيمة الراتب', 'Customer profile': 'ملف العميل', 'Supplier profile': 'ملف المورد', 'Item profile': 'ملف الصنف',
  // finance screens and shared controls (UAT review F16)
  Transactions: 'المعاملات', 'Done editing menu': 'إنهاء تعديل القائمة', hidden: 'مخفية',
  'Every posting to one account with a running balance (debit positive).': 'كل القيود على حساب واحد مع الرصيد الجاري (المدين موجب).',
  Account: 'الحساب', Period: 'الفترة', 'This month': 'هذا الشهر', 'Last month': 'الشهر الماضي', 'Quarter to date': 'الربع حتى تاريخه', 'Last 12 months': 'آخر 12 شهراً', Custom: 'مخصص',
  Opening: 'الرصيد الافتتاحي', Debits: 'المدين', Credits: 'الدائن', Closing: 'الرصيد الختامي', Debit: 'مدين', Credit: 'دائن', Balance: 'الرصيد', Document: 'المستند', Reference: 'المرجع', Description: 'البيان',
  Asset: 'أصول', Liability: 'خصوم', Equity: 'حقوق الملكية', Income: 'إيرادات', Expense: 'مصروفات', 'As of': 'كما في',
  // ledger date ranges and dimensions (UAT retest 8 Dec, R03)
  'All dates': 'كل التواريخ', Today: 'اليوم', 'This week': 'هذا الأسبوع', 'This quarter': 'هذا الربع', 'This year': 'هذه السنة', 'Date range': 'نطاق التاريخ', 'Cost centre': 'مركز التكلفة',
  // type-to-search in every dropdown
  'Type to search…': 'اكتب للبحث…', 'Back to {name}': 'العودة إلى {name}', 'Clear this choice': 'مسح هذا الاختيار', 'No match for': 'لا توجد نتيجة لـ', '{n} more. Type to narrow the list.': '{n} أخرى. اكتب لتضييق القائمة.', 'Search the list': 'ابحث في القائمة',
  'No postings to this account in the period.': 'لا توجد قيود على هذا الحساب في هذه الفترة.', 'No records match these filters.': 'لا توجد سجلات تطابق عوامل التصفية.',
}


/** Reporting and MIS screens (report library, Executive MIS, Profitability & Margins). Added only where the term is new. */
const MIS_AR: Record<string, string> = {
  'Report Library': 'مكتبة التقارير', 'Report library': 'مكتبة التقارير', 'Executive MIS': 'لوحة الإدارة التنفيذية', 'Profitability & Margins': 'الربحية والهوامش',
  'Sales and customers': 'المبيعات والعملاء', 'Profitability and margins': 'الربحية والهوامش', 'Purchasing and suppliers': 'المشتريات والموردون',
  'Inventory and warehouses': 'المخزون والمستودعات', 'Finance and accounts': 'المالية والحسابات', 'HR and payroll': 'الموارد البشرية والرواتب', 'Projects and operations': 'المشاريع والعمليات',
  'Company performance': 'أداء الشركة', 'Performance in the period': 'الأداء خلال الفترة', 'Position on': 'المركز في', 'Net sales': 'صافي المبيعات', 'Cost of goods sold': 'تكلفة البضاعة المباعة',
  'Gross profit': 'إجمالي الربح', 'Gross margin': 'هامش الربح الإجمالي', 'Gross margin %': 'هامش الربح الإجمالي %', 'Markup %': 'نسبة الإضافة %', 'Operating expenses': 'المصروفات التشغيلية',
  'Operating profit': 'الربح التشغيلي', 'Net profit': 'صافي الربح', 'Net margin': 'صافي الهامش', 'Other income': 'إيرادات أخرى', 'Receivables': 'الذمم المدينة', 'Payables': 'الذمم الدائنة',
  'Cash and bank': 'النقد والبنوك', 'Inventory value': 'قيمة المخزون', 'slow-moving': 'بطيء الحركة', 'overdue': 'متأخر', 'Needs attention': 'يحتاج إلى متابعة',
  'Monthly trend': 'الاتجاه الشهري', 'From sales to net profit': 'من المبيعات إلى صافي الربح', 'Receivables by age': 'الذمم المدينة حسب العمر', 'Gross profit by branch': 'إجمالي الربح حسب الفرع',
  'Period': 'الفترة', 'Balance': 'رصيد', 'From': 'من', 'To': 'إلى', 'Compare with': 'مقارنة مع', 'Previous period': 'الفترة السابقة', 'Same period last year': 'نفس الفترة من العام الماضي',
  'No comparison': 'بدون مقارنة', 'Custom dates': 'تواريخ مخصصة', 'This month': 'هذا الشهر', 'Last month': 'الشهر الماضي', 'Last quarter': 'الربع الماضي', 'Year to date': 'منذ بداية السنة',
  'Last year': 'السنة الماضية', 'Last 90 days': 'آخر 90 يوماً', 'Last 12 months': 'آخر 12 شهراً', 'More filters': 'مرشحات إضافية', 'Fewer filters': 'مرشحات أقل', 'Reset filters': 'إعادة ضبط المرشحات',
  'All branches': 'كل الفروع', 'Branch': 'الفرع', 'Compared with': 'مقارنة مع', 'Chart': 'رسم بياني', 'Chart shows': 'يعرض الرسم', 'Table': 'جدول', 'Observations': 'ملاحظات', 'Definitions and method': 'التعريفات والطريقة',
  'Not available': 'غير متاح', 'n/a': 'غير متاح', 'vs': 'مقابل', 'favourable': 'إيجابي', 'unfavourable': 'سلبي', 'Print': 'طباعة', 'Reports': 'التقارير',
  'Favourites': 'المفضلة', 'Recently opened': 'فُتحت مؤخراً', 'Search reports': 'ابحث في التقارير', 'Search every report: name, purpose or keyword…': 'ابحث في كل التقارير: الاسم أو الغرض أو كلمة…',
  'Needs data': 'يحتاج إلى بيانات', 'Limited': 'محدود', 'New': 'جديد', 'Builder': 'المنشئ', 'Report categories': 'فئات التقارير', 'All reports (classic list)': 'كل التقارير (القائمة الكلاسيكية)',
  'Need something else?': 'تحتاج شيئاً آخر؟', 'Shortcuts': 'اختصارات', 'Add to favourites': 'إضافة إلى المفضلة', 'Remove from favourites': 'إزالة من المفضلة', 'Clear search': 'مسح البحث', 'Search categories': 'البحث في الفئات',
  'Customer': 'العميل', 'Salesperson': 'مندوب المبيعات', 'Category': 'الفئة', 'Brand': 'العلامة التجارية', 'Item': 'الصنف', 'Channel': 'القناة', 'Customer type': 'نوع العميل',
  'Back to': 'العودة إلى', 'Report': 'التقرير', 'lines': 'سطور', 'Finance access needed': 'يلزم صلاحية المالية', 'Reconciliation': 'المطابقة', 'Profit and loss': 'الأرباح والخسائر',
  'Branch profitability': 'ربحية الفروع', 'Item (SKU) gross profit': 'إجمالي الربح حسب الصنف', 'Customer gross profit': 'إجمالي الربح حسب العميل', 'Salesperson gross profit': 'إجمالي الربح حسب المندوب',
  'Invoice gross profit': 'إجمالي الربح حسب الفاتورة', 'Below-cost and low-margin sales': 'مبيعات بأقل من التكلفة أو بهامش منخفض', 'Profit bridge': 'جسر الأرباح', 'What-if scenarios': 'سيناريوهات ماذا لو',
  'Margin erosion': 'تآكل الهامش', 'Sales target achieved': 'نسبة تحقيق هدف المبيعات', 'Markup': 'نسبة الإضافة', 'Not costed yet': 'لم تُحتسب تكلفته بعد',
  'Sales, margin, profit and expenses for the period from the general ledger, beside receivables, payables, cash and stock on the end date.': 'المبيعات والهامش والأرباح والمصروفات للفترة من دفتر الأستاذ العام، إلى جانب الذمم المدينة والدائنة والنقد والمخزون في تاريخ النهاية.',
  'The comparison period has no postings, so no comparison is shown.': 'لا توجد قيود في فترة المقارنة، لذلك لا تظهر مقارنة.', 'The comparison period has no sales in these books, so no comparison is shown.': 'لا توجد مبيعات في فترة المقارنة، لذلك لا تظهر مقارنة.',
  'Period figures cover': 'أرقام الفترة تغطي', 'Balances are as of': 'الأرصدة كما في', 'due in 14 days': 'مستحق خلال 14 يوماً', 'over 60 days': 'أكثر من 60 يوماً', 'of': 'من', 'Gross profit heatmap': 'خريطة حرارية لإجمالي الربح', 'Discount impact': 'أثر الخصومات', 'Returns and credit notes': 'المرتجعات والإشعارات الدائنة',
}
for (const [k, v] of Object.entries(MIS_AR)) if (!(k in AR)) AR[k] = v
/** Colourful report workspace and My dashboards (10 Dec). Added only where the term is new. */
const DASH_AR: Record<string, string> = {
  'My dashboards': 'لوحاتي', 'My dashboard': 'لوحتي', 'Dashboard': 'لوحة', 'New dashboard': 'لوحة جديدة', 'Edit dashboard': 'تعديل اللوحة', 'Done': 'تم',
  'Add widget': 'إضافة عنصر', 'Change widget': 'تغيير العنصر', 'Delete dashboard': 'حذف اللوحة', 'Dashboard name': 'اسم اللوحة', 'Add to dashboard': 'إضافة إلى اللوحة',
  'Build your own dashboards from widgets, or start from a template. Saved for you, in this browser, for this company.': 'أنشئ لوحاتك من العناصر أو ابدأ من قالب. تُحفظ لك في هذا المتصفح ولهذه الشركة.',
  'What to show': 'ما يُعرض', 'Shown as': 'طريقة العرض', 'Break down by': 'التفصيل حسب', 'How many': 'العدد', 'Size': 'الحجم', 'Colour': 'اللون', 'Title (optional)': 'العنوان (اختياري)', 'Preview': 'معاينة',
  'Small': 'صغير', 'Medium': 'متوسط', 'Large': 'كبير', 'Full width': 'بعرض كامل', 'Figure': 'رقم', 'Trend': 'اتجاه', 'Bar chart': 'رسم أعمدة', 'Share': 'الحصة', 'Top list': 'القائمة الأعلى',
  'Metric colour': 'لون المقياس', 'Teal': 'أزرق مخضر', 'Violet': 'بنفسجي', 'Blue': 'أزرق', 'Navy': 'كحلي', 'Amber': 'كهرماني',
  'Year to date': 'منذ بداية السنة', 'This quarter': 'هذا الربع', 'Today': 'اليوم', 'Move earlier': 'نقل للأمام', 'Move later': 'نقل للخلف', 'Remove': 'إزالة', 'Change': 'تغيير', 'Arrange': 'ترتيب',
  'Start from': 'البدء من', 'Blank dashboard': 'لوحة فارغة', 'Start from a template': 'البدء من قالب', 'Sales overview': 'نظرة على المبيعات', 'Profitability': 'الربحية', 'Cash and receivables': 'النقد والذمم المدينة', 'Inventory': 'المخزون',
  'This dashboard has no widgets yet': 'لا توجد عناصر في هذه اللوحة بعد', 'No figures for your role yet': 'لا توجد أرقام لدورك بعد', 'Delete this dashboard?': 'حذف هذه اللوحة؟',
  'Cost of goods sold': 'تكلفة البضاعة المباعة', 'Quantity sold': 'الكمية المباعة', 'Invoices': 'الفواتير', 'Customers buying': 'العملاء المشترون', 'Overdue receivables': 'الذمم المدينة المتأخرة', 'Payables': 'الذمم الدائنة', 'Locations below reorder': 'مواقع تحت حد إعادة الطلب',
  'Month': 'الشهر', 'Salesman': 'المندوب', 'Region': 'المنطقة', 'Days overdue': 'أيام التأخير', 'Warehouse': 'المستودع', 'vs previous period': 'مقابل الفترة السابقة', 'more not shown': 'أخرى غير معروضة',
  'Key figures': 'الأرقام الرئيسية', 'Hide charts': 'إخفاء الرسوم', 'Show charts': 'إظهار الرسوم', 'Worked out from the rows of this report, after the filters.': 'محسوبة من صفوف هذا التقرير بعد المرشحات.',
  'over time': 'عبر الزمن', 'Top': 'أعلى', 'by': 'حسب', 'Share by': 'الحصة حسب', 'more in the table': 'أخرى في الجدول', 'Records': 'السجلات', 'Rows': 'الصفوف', 'average': 'المتوسط',
  'Pie chart': 'رسم دائري', 'Others': 'أخرى', 'Total': 'الإجمالي', 'Count': 'العدد', 'Quantity': 'الكمية', 'legend': 'مفتاح الرسم', 'Share of total': 'الحصة من الإجمالي', 'share of total': 'الحصة من الإجمالي',
  'click a slice to filter the table': 'انقر على شريحة لتصفية الجدول', 'Share of': 'حصة', 'gross profit': 'إجمالي الربح', 'net sales': 'صافي المبيعات', 'Share of net sales': 'حصة صافي المبيعات',
  'Sales mix by branch': 'توزيع المبيعات حسب الفرع', 'Gross profit mix by category': 'توزيع إجمالي الربح حسب الفئة', 'Nothing to split in this period': 'لا يوجد ما يُوزَّع في هذه الفترة',
  'negative value is not part of the pie': 'قيمة سالبة غير مشمولة في الرسم', 'negative values are not part of the pie': 'قيم سالبة غير مشمولة في الرسم',
  'A full pie of how the total splits, with each slice\'s value and share.': 'رسم دائري كامل لتوزيع الإجمالي مع قيمة وحصة كل شريحة.',
  "Each branch's share of net sales in the period; click a branch to open branch profitability.": 'حصة كل فرع من صافي المبيعات في الفترة؛ انقر على فرع لفتح ربحية الفروع.',
  "Which item categories earn the period's gross profit; click one to open category gross profit.": 'فئات الأصناف التي تحقق إجمالي ربح الفترة؛ انقر على فئة لفتح إجمالي الربح حسب الفئة.',
  'How the total splits; small shares are grouped as Others. Click a slice to see its transactions.': 'كيف يتوزع الإجمالي؛ تُجمع الحصص الصغيرة تحت أخرى. انقر على شريحة لعرض حركاتها.',
  'Filtered by': 'مُصفّى حسب', 'Clear selection': 'مسح التحديد', 'Showing all.': 'يُعرض الكل.', 'Pick it again to clear it.': 'اختره مرة أخرى لمسحه.', 'Show the chart': 'عرض الرسم', 'Show as a table': 'عرض كجدول',
  'Open the report behind this widget': 'فتح التقرير الخاص بهذا العنصر', 'Day': 'اليوم',
  'Click a bar, slice, row or month to filter the other widgets. Point at a chart for its figures.': 'انقر على عمود أو شريحة أو صف أو شهر لتصفية العناصر الأخرى. أشر إلى الرسم لعرض أرقامه.',
  'No sales match': 'لا توجد مبيعات مطابقة', 'Widen the dates or clear a filter.': 'وسّع التواريخ أو امسح مرشحاً.', 'Clear filters': 'مسح المرشحات', 'Saved reports': 'التقارير المحفوظة', 'Only me': 'أنا فقط',
}
for (const [k, v] of Object.entries(DASH_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(MORE_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(SCREENS_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(PICTURES_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(PARTY_NEW_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(PAPER_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(READ_BILL_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(CLASSIC_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(DOCS_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(FLOW_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(BRD_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(STOCKSTATUS_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(PREVIEW_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(WINDOW_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(ITEMSEARCH_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(DECLINE_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(EMAIL_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(TRANSFER_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(LANDED_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(INSIGHT_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(CPRICES_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(CHAINDEL_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(MULTIADD_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(CATREPORTS_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(SELECTION_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(REPORTS_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(R8_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(R8_COUNT_AR)) if (!(k in COUNT_AR)) COUNT_AR[k] = v
for (const [k, v] of Object.entries(OLDER_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(DEC16_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(GRID_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(OLDER_COUNT_AR)) if (!(k in COUNT_AR)) COUNT_AR[k] = v
for (const [k, v] of Object.entries(R9A_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(R9A_COUNT_AR)) if (!(k in COUNT_AR)) COUNT_AR[k] = v
for (const [k, v] of Object.entries(R10_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(R10_COUNT_AR)) if (!(k in COUNT_AR)) COUNT_AR[k] = v
for (const [k, v] of Object.entries(R11_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(R12_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(MOBILE_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(R13_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(R14_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(CASHVAT_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(R15_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(AUDIT_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(DN_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(DEC22_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(DEC26_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(DEC28_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(DEC29_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(DEC30_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(DEC31_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(JAN1_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(DEC31_COUNT_AR)) if (!(k in COUNT_AR)) COUNT_AR[k] = v
for (const [k, v] of Object.entries(TEMPLATES_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(CASH_SALE_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(DEC28_COUNT_AR)) if (!(k in COUNT_AR)) COUNT_AR[k] = v
for (const [k, v] of Object.entries(FREEZE_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(EXPLORER_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(UAT26_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(FORMS26_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(DEC23_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(DEC24_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(HOMETABS_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(HOMETABS_COUNT_AR)) if (!(k in COUNT_AR)) COUNT_AR[k] = v
for (const [k, v] of Object.entries(DRAFTS_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(STUDIO_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(SETUP_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(SETUP_COUNT_AR)) if (!(k in COUNT_AR)) COUNT_AR[k] = v
for (const [k, v] of Object.entries(CRM_AR)) if (!(k in AR)) AR[k] = v
// the newest lists go last: a word that already has its Arabic on other screens (Failed, Send, No answer, Live) keeps it
for (const [k, v] of Object.entries(EINVSEND_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(EINVPROVIDER_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(DEC25_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(EXPIRY_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(TALLY_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(HELP_ASK_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(COPY_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(NOTES_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(COMMISSION_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(UAT31_AR)) if (!(k in AR)) AR[k] = v
for (const [k, v] of Object.entries(UAT31_COUNT_AR)) if (!(k in COUNT_AR)) COUNT_AR[k] = v

export function t(s: string): string {
  return current === 'ar' ? AR[s] ?? s : s
}
/** A sentence with values in it (UAT 11 Dec, Arabic panels): the English template is the key, e.g. '{n} days', and its
 *  Arabic in MORE_AR, e.g. '{n} يوماً'; each {name} is filled in after translating, so the words move and the values stay. */
export function tf(template: string, vals: Record<string, string | number>): string {
  const tr = current === 'ar' ? arAgree(t(template), vals) : t(template)
  return tr.replace(/\{(\w+)\}/g, (m, k: string) => (k in vals ? iso(vals[k]) : m))
}
/** Round 10 (UAT retest, Arabic): a count written before وحدة (unit) or موقع (location) in a sentence takes the Arabic number
 *  forms: one is "وحدة واحدة", two "وحدتان", three to ten "3 وحدات", eleven and up stay "12 وحدة". After من ("of") the two
 *  is "وحدتين". Only a whole-number value is changed; anything else is left as written. */
const AR_NOUN: Record<string, { one: string; two: string; twoOf: string; few: string }> = {
  'وحدة': { one: 'وحدة واحدة', two: 'وحدتان', twoOf: 'وحدتين', few: 'وحدات' },
  'موقع': { one: 'موقع واحد', two: 'موقعان', twoOf: 'موقعين', few: 'مواقع' },
}
export function arAgree(s: string, vals: Record<string, string | number>): string {
  return s.replace(/(من )?\{(\w+)\} (وحدة|موقع)(?![\u0600-\u06FF])/g, (m, of: string | undefined, k: string, noun: string) => {
    if (!(k in vals)) return m
    const n = Number(String(vals[k]).replace(/,/g, ''))
    if (!Number.isInteger(n) || n < 0) return m
    const f = AR_NOUN[noun], pre = of ?? ''
    if (n === 1) return `${pre}${f.one}`
    if (n === 2) return `${pre}${of ? f.twoOf : f.two}`
    if (n >= 3 && n <= 10) return `${pre}{${k}} ${f.few}`
    return m
  })
}
/** Numbers inside Arabic text (UAT 11 Dec: a phone number and "30 days" printed reversed). A value set into a translated
 *  sentence keeps its own direction: wrapped in Unicode isolates, first-strong (FSI) so a number, code or amount runs left
 *  to right while an Arabic date or word stays right to left. English is left exactly as it was. */
const FSI = '\u2068', LRI = '\u2066', PDI = '\u2069'
export function iso(v: string | number): string {
  return current === 'ar' && v !== '' ? FSI + v + PDI : String(v)
}
/** Always left to right inside Arabic text: a phone number, an IBAN, a TRN. */
export function isoLtr(v: string | number): string {
  return current === 'ar' && v !== '' ? LRI + v + PDI : String(v)
}
/** 26 Dec (UAT, Arabic: boxes in tooltips): the marks above are invisible in the page, but a browser's own tooltip may draw them
 *  as small boxes, so text for a title, placeholder or aria-label carries none. */
export const plainAttr = (s: string): string => s.replace(/[\u2066-\u2069]/g, '')
/** A tooltip, a placeholder or a spoken name, in the screen's language. */
export const tAttr = (s: string): string => {
  const out = plainAttr(t(s))
  // a sample such as "e.g. Al Quoz" keeps the sample as it would be typed; only the words around it are translated
  return current === 'ar' && out === s && s.startsWith('e.g. ') ? `مثال: ${s.slice(5)}` : out
}
/** The same, for a sentence whose values are elements (a bold amount, a link): the translated words and the values in order. */
export function tfParts<T>(template: string, vals: Record<string, T>): (string | T)[] {
  return t(template).split(/(\{\w+\})/).filter(x => x !== '').map(x => {
    const m = /^\{(\w+)\}$/.exec(x)
    if (!m || !(m[1] in vals)) return x
    const v = vals[m[1]]
    return typeof v === 'string' || typeof v === 'number' ? iso(v) : v
  })
}
/** 31 Dec (UAT, Arabic): a short line put together with its figures ("3 instalments past due", "2 invoices of AED 40K owed"), as
 *  the cards show it. Its figures become {n}, {n2}… and the sentence is looked up that way; one not known stays as it is. */
export function tNum(s: string): string {
  if (current !== 'ar' || s in AR) return t(s)
  const vals: Record<string, string> = {}
  let i = 0
  const key = s.replace(/(?:\b[A-Z]{3} )?[-−]?\d[\d.,]*(?:[KMB]\b)?/g, m => { const k = i++ ? `n${i}` : 'n'; vals[k] = m; return `{${k}}` })
  return i && key in AR ? tf(key, vals) : t(s)
}
/** Translate only when the whole child is a plain string. */
export function tn<T>(v: T): T | string { return typeof v === 'string' ? t(v) : v }

/** A document's status or a list tab, which reads as a state, not as a command: "Open" is مفتوحة (open documents), not
 *  فتح (the verb on a button). Falls back to the ordinary translation. */
const STATUS_AR: Record<string, string> = {
  Open: 'مفتوحة', Overdue: 'متأخرة', Paid: 'مدفوعة', 'Partly paid': 'مدفوعة جزئياً', Unpaid: 'غير مدفوعة', All: 'الكل', Draft: 'مسودة', Posted: 'مرحّلة',
  Confirmed: 'مؤكدة', Delivered: 'مسلّمة', 'Partly delivered': 'مسلّمة جزئياً', Cancelled: 'ملغاة', Closed: 'مغلقة', Sent: 'مرسلة', Accepted: 'مقبولة',
  Won: 'مكسوبة', Lost: 'خاسرة', Expired: 'منتهية', Received: 'مستلمة', 'Partially Received': 'مستلمة جزئياً', 'In Transit': 'قيد النقل', 'Pending Receipt': 'بانتظار الاستلام', 'Pending Billing': 'بانتظار الفوترة', 'Closed (Billed)': 'مغلقة (مفوترة)', Approved: 'معتمدة',
  Rejected: 'مرفوضة', 'Awaiting approval': 'بانتظار الاعتماد', 'On credit hold': 'موقوفة ائتمانياً', Pending: 'معلّقة', Done: 'منجزة', Active: 'نشطة', Inactive: 'غير نشطة',
}
export function tStatus(s: string): string {
  return current === 'ar' ? STATUS_AR[s] ?? t(s) : s
}

/** A count with its noun, plural-aware in both languages (retest item 6: "1 line" in Arabic): English "1 line" / "3 lines";
 *  Arabic uses the noun's dual and plural forms from COUNT_AR ("بند واحد", "بندان", "3 بنود", "12 بنداً"), and falls back to
 *  the number and the translated noun when a noun has no forms there. */
export function tCount(n: number, one: string, many: string): string {
  if (current !== 'ar') return `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
  const f = COUNT_AR[one]
  if (!f) return `${iso(n.toLocaleString('en-GB'))} ${t(n === 1 ? one : many)}`
  // zero takes the plural, as 3 to 10 do ("0 سجلات", not "0 سجلاً")
  const k = n === 1 ? f.one : n === 2 ? f.two : n === 0 || (n % 100 >= 3 && n % 100 <= 10) ? f.few : f.many
  return k.replace('{n}', iso(n.toLocaleString('en-GB')))
}
/** A list footer's "Total (1 row)" / "Total (12 rows)" (round 3: it read "Total (1 rows)"), with the Arabic count forms. */
export function tTotalRows(n: number): string {
  return tf('Total ({rows})', { rows: tCount(n, 'row', 'rows') })
}
/** An account or account group name on screen: its own Arabic name when it has one, else the Arabic of a standard system
 *  account or group (ACCOUNT_AR), else as it was named. English screens always show the name as it is. */
export function tAccount(name: string | undefined, nameAr?: string): string {
  if (!name) return name ?? ''
  if (current !== 'ar') return name
  return nameAr?.trim() || ACCOUNT_AR[name] || AR[name] || name
}
/** A journal narration on screen ("Invoice SI-0012 to Al Noor Trading"): on Arabic screens the words around the document
 *  numbers and names are Arabic, and the numbers and names stay as written. A narration no pattern knows is shown as is. */
export function tMemo(memo: string | undefined): string {
  if (!memo || current !== 'ar') return memo ?? ''
  if (memo in AR) return AR[memo]
  for (const [re, ar] of MEMO_AR) {
    const m = re.exec(memo)
    if (m) return ar.replace(/\$(\d)/g, (_, i: string) => iso(m[Number(i)] ?? ''))
  }
  return memo
}
/** A role's name on screen (round 9: "Owner" stayed English in Arabic): the Arabic of a starting role, else the ordinary
 *  translation, else the name as the company typed it. Display only: the stored role name is never changed. */
export function tRole(name: string | undefined): string {
  if (!name) return name ?? ''
  return current === 'ar' ? R9A_ROLE_AR[name] ?? AR[name] ?? name : name
}
/** Between the items of a list in a sentence (round 9): the Arabic comma on Arabic screens. */
export const listComma = () => (current === 'ar' ? '، ' : ', ')
/** Items in a sentence: "a, b and c"; in Arabic "a، b وc" (the و joins the last item). */
export function joinList(parts: string[]): string {
  if (parts.length < 2) return parts.join('')
  const and = current === 'ar' ? ' و' : ' and '
  return parts.slice(0, -1).join(listComma()) + and + parts[parts.length - 1]
}
/** Right-to-left screens: charts run from the right (time axis reversed, value axis on the right). */
export const isRtl = () => current === 'ar'
