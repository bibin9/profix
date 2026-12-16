/** Round 11 (UAT retest after PR 46, Arabic receivables page): the report toolbar and filter chips words that still
 *  showed in English. An entry already in AR wins. */
export const R11_AR: Record<string, string> = {
  'Clear all': 'مسح الكل',
  'Quick range…': 'نطاق سريع…',
  'All groups': 'كل المجموعات',
  'All SKUs': 'كل الأصناف',
  'No grouping': 'بدون تجميع',
  'Click a bar to filter the table': 'انقر على عمود لتصفية الجدول',
  'Value by category': 'القيمة حسب الفئة', 'Quantity moved by type': 'الكمية المنقولة حسب النوع',
  'Outstanding quantity by destination': 'الكمية المعلقة حسب الوجهة', 'Outstanding value by status': 'القيمة المعلقة حسب الحالة',
  'Outstanding by age': 'المستحق حسب العمر', 'Stock value by age': 'قيمة المخزون حسب العمر',
  'Gross margin by category': 'هامش الربح الإجمالي حسب الفئة', 'Method.': 'طريقة الحساب.', '0–30 days': '0–30 يوماً',
  // the Method line under each report (15 Dec): the server build drops "(demo scope)", so both wordings are here
  'Valuation: moving weighted average cost per SKU (company-wide), or first in, first out when set in Company Profile. Landed costs (freight, duty, clearing) are added to the receipt they belong to. Transfers move stock at the current cost.':
    'التقييم: متوسط التكلفة المرجح المتحرك لكل صنف (على مستوى الشركة)، أو الوارد أولاً صادر أولاً إذا تم ضبطه في ملف الشركة. تُضاف تكاليف الشحن والرسوم الجمركية والتخليص إلى الاستلام الذي تخصه. تنقل التحويلات المخزون بالتكلفة الحالية.',
  'Movements are valued at moving weighted average cost at the time of posting. Click a row to open the source document.':
    'تُقيَّم الحركات بمتوسط التكلفة المرجح المتحرك وقت الترحيل. انقر على صف لفتح المستند المصدر.',
  'Outstanding = dispatched − received as of the selected date. Value at moving average cost. A branch filter matches the origin or destination.':
    'المعلق = المُرسل − المُستلم حتى التاريخ المحدد. القيمة بمتوسط التكلفة المتحرك. يطابق عامل تصفية الفرع المصدر أو الوجهة.',
  'Available = on hand − reserved for confirmed sales orders. Suggested quantity brings available to 2× reorder level, rounded up to a carton of 10. Current stock (live).':
    'المتاح = الموجود − المحجوز لأوامر البيع المؤكدة. الكمية المقترحة ترفع المتاح إلى ضعف حد إعادة الطلب، مقربة إلى أعلى لكرتونة من 10. المخزون الحالي (مباشر).',
  'Outstanding value at PO unit cost, excluding VAT. Overdue when the expected date has passed with quantity outstanding.':
    'القيمة المعلقة بتكلفة الوحدة في أمر الشراء، دون ضريبة القيمة المضافة. يُعد متأخراً إذا مر التاريخ المتوقع ولا تزال هناك كمية معلقة.',
  'Ageing by days past invoice due date (invoice date + customer credit days) on the as-of date. Balances include 5% VAT (demo scope). Payments are applied in full to the invoice they were recorded against.':
    'الأعمار حسب الأيام بعد تاريخ استحقاق الفاتورة (تاريخ الفاتورة + أيام ائتمان العميل) في تاريخ التقرير. تشمل الأرصدة ضريبة القيمة المضافة 5% (نطاق تجريبي). تُطبَّق الدفعات بالكامل على الفاتورة التي سُجلت عليها.',
  'Ageing by days past invoice due date (invoice date + customer credit days) on the as-of date. Balances include 5% VAT. Payments are applied in full to the invoice they were recorded against.':
    'الأعمار حسب الأيام بعد تاريخ استحقاق الفاتورة (تاريخ الفاتورة + أيام ائتمان العميل) في تاريخ التقرير. تشمل الأرصدة ضريبة القيمة المضافة 5%. تُطبَّق الدفعات بالكامل على الفاتورة التي سُجلت عليها.',
  'FIFO layers per warehouse: on-hand quantity is matched to the most recent inbound movements (opening, purchase receipts, transfers in), and each layer is aged from its inbound date. Valued at moving average cost.':
    'طبقات الوارد أولاً صادر أولاً لكل مستودع: تُطابق الكمية الموجودة مع أحدث الحركات الواردة (الافتتاحي، استلامات الشراء، التحويلات الواردة)، ويُحسب عمر كل طبقة من تاريخ ورودها. التقييم بمتوسط التكلفة المتحرك.',
  'Revenue excludes VAT. Cost of goods sold uses the moving weighted average cost at the moment of delivery.':
    'الإيرادات لا تشمل ضريبة القيمة المضافة. تكلفة البضاعة المباعة بمتوسط التكلفة المرجح المتحرك لحظة التسليم.',
  'Accounting entries and VAT are illustrative demo scope.': 'القيود المحاسبية وضريبة القيمة المضافة للعرض التجريبي فقط.',
  // empty-table messages on the report pages (15 Dec)
  'No stock on hand for this selection on the as-of date.': 'لا يوجد مخزون لهذا الاختيار في تاريخ التقرير.',
  'No stock movements in this date range for the selected filters.': 'لا توجد حركات مخزون ضمن هذه الفترة لعوامل التصفية المحددة.',
  'Nothing in transit for this selection.': 'لا شيء قيد النقل لهذا الاختيار.',
  'No low-stock items here. Every location in this selection is at or above its reorder level.': 'لا توجد أصناف منخفضة المخزون هنا. كل موقع في هذا الاختيار عند حد إعادة الطلب أو أعلى منه.',
  'No purchase orders for this selection.': 'لا توجد أوامر شراء لهذا الاختيار.',
  'No unpaid invoices for this selection.': 'لا توجد فواتير غير مدفوعة لهذا الاختيار.',
  'No stock on hand for this selection.': 'لا يوجد مخزون لهذا الاختيار.',
  'No invoices in this date range for the selected filters.': 'لا توجد فواتير ضمن هذه الفترة لعوامل التصفية المحددة.',
  'No deliveries in this date range for the selected filters.': 'لا توجد عمليات تسليم ضمن هذه الفترة لعوامل التصفية المحددة.',
  // report subtitles and the stock ledger's summary table (15 Dec)
  'Transfer in': 'تحويل وارد', 'Transfer out': 'تحويل صادر',
  'Showing 6 of {n} SKU–warehouse balances. Filter by SKU to focus the summary.': 'عرض 6 من {n} أرصدة صنف ومستودع. صفِّ حسب الصنف لتركيز الملخص.',
  'Quantity and value on hand at each location on the as-of date.': 'الكمية والقيمة الموجودة في كل موقع في تاريخ التقرير.',
  'Every posted stock movement in the date range, with opening and closing quantity per SKU and location.': 'كل حركة مخزون مرحّلة ضمن الفترة، مع الكمية الافتتاحية والختامية لكل صنف وموقع.',
  'Dispatched transfers not yet fully received, plus transfers completed in the last 14 days.': 'التحويلات المرسلة التي لم تُستلم بالكامل، إضافة إلى التحويلات المكتملة خلال آخر 14 يوماً.',
  'Dispatched transfers not yet fully received, plus transfers completed in the last 14 days, and imports billed by the supplier but not yet received.': 'التحويلات المرسلة التي لم تُستلم بالكامل، إضافة إلى التحويلات المكتملة خلال آخر 14 يوماً، والواردات التي فوترها المورد ولم تُستلم بعد.',
  'Billed, not received': 'مفوترة، لم تُستلم',
  'Locations where available stock is below the reorder level, with stock at other locations to transfer from.': 'المواقع التي يقل فيها المخزون المتاح عن حد إعادة الطلب، مع المخزون في المواقع الأخرى للتحويل منها.',
  'Purchase order lines with ordered, received and outstanding quantities. Includes every open order plus orders raised in the date range.': 'بنود أوامر الشراء مع الكميات المطلوبة والمستلمة والمعلقة. يشمل كل أمر مفتوح والأوامر الصادرة ضمن الفترة.',
  'Unpaid customer invoices grouped by how far past their due date they are.': 'فواتير العملاء غير المدفوعة مجمعة حسب مدة تأخرها عن تاريخ الاستحقاق.',
  'How long current stock has been held at each location, split into age bands.': 'مدة بقاء المخزون الحالي في كل موقع، مقسمة إلى فئات عمرية.',
  'Invoiced sales lines (tax invoices, less credit notes) in the date range with revenue, cost of goods sold and gross margin.': 'بنود المبيعات المفوترة (الفواتير الضريبية ناقص الإشعارات الدائنة) ضمن الفترة مع الإيرادات وتكلفة البضاعة المباعة وهامش الربح الإجمالي.',
  'Delivered sales lines in the date range with revenue, cost of goods sold and gross margin.': 'بنود المبيعات المسلّمة ضمن الفترة مع الإيرادات وتكلفة البضاعة المباعة وهامش الربح الإجمالي.',
  // 15 Dec (order lines compared with Business Central): margin, held and coming on the sales order, billed on the purchase order
  'No cost': 'لا توجد تكلفة', 'Margin {pct}': 'الهامش {pct}', 'Margin -': 'الهامش -', 'sells for': 'يُباع بـ',
  'Margin: no cost on any line': 'الهامش: لا توجد تكلفة لأي سطر', '({n} without cost left out)': '(استُبعد {n} بدون تكلفة)',
  'This item has no cost yet: no receipt and no standard cost. Its margin cannot be worked out.': 'لا توجد تكلفة لهذا الصنف بعد: لا استلام ولا تكلفة قياسية. لا يمكن حساب هامشه.',
  'After every discount, against current average cost. Seen by Owner, Finance and Branch Manager only.': 'بعد كل الخصومات، مقابل متوسط التكلفة الحالي. يراه المالك والمالية ومدير الفرع فقط.',
  "After every discount, against the item's current average cost. Seen by Owner, Finance and Branch Manager only.": 'بعد كل الخصومات، مقابل متوسط تكلفة الصنف الحالي. يراه المالك والمالية ومدير الفرع فقط.',
  'Ordered, less what has gone out': 'المطلوب ناقص ما تم إرساله',
  'Held for open sales orders': 'محجوز لأوامر بيع مفتوحة', 'Coming in on purchase orders': 'وارد على أوامر الشراء',
  'first expected {date}': 'أول وصول متوقع {date}', '{n} coming on purchase orders': '{n} وارد على أوامر الشراء', '{n} held for open sales orders': '{n} محجوز لأوامر بيع مفتوحة',
  'Profit on the line as a share of what it sells for after every discount, against the item\'s current average cost. "No cost" when the item has none yet. Seen by Owner, Finance and Branch Manager only.':
    'ربح السطر كنسبة مما يُباع به بعد كل الخصومات، مقابل متوسط تكلفة الصنف الحالي. "لا توجد تكلفة" إذا لم تكن له تكلفة بعد. يراه المالك والمالية ومدير الفرع فقط.',
  'Ordered, less what has already gone out on delivery notes: what the warehouse still has to send.': 'المطلوب ناقص ما خرج على إشعارات التسليم: ما يزال على المستودع إرساله.',
  'Received and put on a supplier bill': 'مستلم ومسجل في فاتورة المورد', '{n} to bill': '{n} للفوترة',
}

/** Words shown inside report tables (15 Dec). Kept apart from the shared dictionary, where "Open" is the verb "to open" and
 *  "Receipts" means receipt vouchers: in a report a status or a stock movement needs its own Arabic. */
export const R11_REPORT_WORDS_AR: Record<string, string> = {
  'Opening stock': 'المخزون الافتتاحي', 'Purchase receipt': 'استلام مشتريات', 'Sales delivery': 'تسليم مبيعات', 'Transfer dispatch': 'إرسال تحويل',
  'Transfer receipt': 'استلام تحويل', 'Purchase return': 'مرتجع مشتريات', 'Sales return': 'مرتجع مبيعات', 'Stock entry in': 'إدخال مخزون',
  'Stock entry out': 'إخراج مخزون', Open: 'مفتوح', Received: 'مستلم', 'Partially Received': 'مستلم جزئياً', Overdue: 'متأخر', 'In Transit': 'قيد النقل',
  Pending: 'معلق', Dispatched: 'تم الإرسال', None: 'لا يوجد', 'None available': 'لا يوجد متاح', more: 'أخرى', Transfer: 'تحويل', Purchase: 'شراء',
  'Get quotes': 'طلب عروض أسعار', 'Not costed yet': 'لم تُحتسب تكلفته بعد',
  'Reserved elsewhere': 'محجوز في مواقع أخرى', 'No stock elsewhere': 'لا مخزون في مواقع أخرى', 'None in your branches': 'لا يوجد في فروعك',
}
