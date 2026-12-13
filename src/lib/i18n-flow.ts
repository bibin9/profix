/** Arabic for the continuous document workflow (BRD v1.2, BR-49 line flags, BR-52/53 price history, BR-54/55/57 linked documents and next steps). */
export const FLOW_AR: Record<string, string> = {
  // line flags (BR-49)
  'here': 'هنا', 'available': 'متاح', 'in': 'في', 'Last': 'الأخير', 'First from them': 'أول شراء منهم', 'First sale to them': 'أول بيع لهم', 'Bottom': 'الحد الأدنى',
  'On order': 'قيد الطلب', 'In other stores': 'في مخازن أخرى', 'Best supplier': 'أفضل مورد', 'Best': 'الأفضل', 'Go to the line': 'انتقل إلى السطر',
  // price history (BR-52, BR-53)
  'History': 'السجل', 'Price history of {sku}': 'سجل أسعار {sku}', 'Price history · {sku}': 'سجل الأسعار · {sku}', 'Sold': 'مباع', 'Bought': 'مشترى',
  'to this customer': 'لهذا العميل', 'from this supplier': 'من هذا المورد', 'all parties': 'كل الأطراف', 'this customer': 'هذا العميل', 'this supplier': 'هذا المورد',
  'No earlier price for {who}.': 'لا يوجد سعر سابق لـ {who}.', 'No earlier price for this item.': 'لا يوجد سعر سابق لهذا الصنف.', 'Loading…': 'جارٍ التحميل…',
  'Net rate per': 'السعر الصافي لكل', 'unit': 'وحدة', 'after discounts': 'بعد الخصومات', 'The line keeps the rate you typed.': 'يحتفظ السطر بالسعر الذي أدخلته.',
  'Click for the full history.': 'انقر لعرض السجل الكامل.', 'entered in': 'أُدخل بـ', 'of': 'من', 'Sales or purchase': 'مبيعات أو مشتريات', 'Whose prices': 'أسعار من',
  'This customer': 'هذا العميل', 'All customers': 'كل العملاء', 'This supplier': 'هذا المورد', 'All suppliers': 'كل الموردين', 'From': 'من', 'To': 'إلى',
  'List price': 'سعر القائمة', 'bottom': 'الحد الأدنى', 'average cost': 'متوسط التكلفة', 'Lowest': 'الأدنى', 'Highest': 'الأعلى', 'Average': 'المتوسط',
  'Net rates per {uom} after line and document discounts, compared in {base} at each document\'s own exchange rate.': 'الأسعار الصافية لكل {uom} بعد خصومات السطر والمستند، مقارنة بـ {base} بسعر صرف كل مستند.',
  'Purchase orders show the rate ordered; supplier bills the rate invoiced.': 'تعرض أوامر الشراء السعر المطلوب، وفواتير الموردين السعر المفوتر.',
  'No earlier price for this {party} in these dates.': 'لا يوجد سعر سابق لهذا {party} في هذه التواريخ.', 'No earlier price in these dates.': 'لا يوجد سعر سابق في هذه التواريخ.',
  '{n} more on this line': '{n} إضافية على هذا السطر', 'Gross rate': 'السعر الإجمالي', 'Net rate': 'السعر الصافي', 'less': 'ناقص', 'Purchase prices are not shown to your role.': 'أسعار الشراء لا تظهر لدورك.',
  'Your role cannot see selling prices.': 'لا يمكن لدورك رؤية أسعار البيع.', 'Your role cannot see purchase prices.': 'لا يمكن لدورك رؤية أسعار الشراء.',
  "Your role sees only the current customer's prices.": 'يرى دورك أسعار العميل الحالي فقط.', 'Supplier bill': 'فاتورة المورد', 'customer': 'عميل', 'supplier': 'مورد',
  // linked documents (BR-54)
  'Linked documents ({n})': 'المستندات المرتبطة ({n})', 'Linked documents': 'المستندات المرتبطة', 'this document': 'هذا المستند',
  'Every document of this process, before and after this one. Open one to work on it; this document stays open.': 'كل مستندات هذه العملية قبل هذا المستند وبعده. افتح أياً منها للعمل عليه؛ يبقى هذا المستند مفتوحاً.',
  'None yet': 'لا يوجد بعد', 'Direct sale, no quotation': 'بيع مباشر بدون عرض سعر', 'Not quoted yet': 'لم يُسعّر بعد', 'Direct invoice, no order': 'فاتورة مباشرة بدون أمر',
  'No order yet': 'لا يوجد أمر بعد', 'Nothing delivered yet': 'لم يُسلّم شيء بعد', 'Not invoiced yet': 'لم تُصدر فاتورة بعد', 'Nothing received yet': 'لم يُستلم شيء بعد',
  'Received without an order': 'استُلم بدون أمر', 'Not billed yet': 'لم تُسجّل فاتورة بعد', 'Nothing paid yet': 'لم يُدفع شيء بعد', 'Sales order': 'أمر البيع', 'Delivery': 'التسليم',
  'Receipt': 'الاستلام', 'Goods receipt': 'إيصال استلام البضاعة', 'Payment': 'الدفع', 'Returns and credit notes': 'المرتجعات والإشعارات الدائنة', 'Returns and debit notes': 'المرتجعات والإشعارات المدينة',
  '{amount} to collect, due {date}': '{amount} للتحصيل، مستحق في {date}', '{amount} to pay, due {date}': '{amount} للدفع، مستحق في {date}',
  'Valid until {date}: waiting for the customer': 'صالح حتى {date}: بانتظار العميل', '{n} units still to deliver': '{n} وحدة متبقية للتسليم',
  '{n} units still to come': '{n} وحدة متبقية للوصول', '{n} units received, not billed': '{n} وحدة مستلمة غير مفوترة', 'Credit note {no}': 'إشعار دائن {no}', 'Debit note {no}': 'إشعار مدين {no}',
  'Customer receipt': 'سند قبض', 'Supplier payment': 'دفعة مورد', 'Delivery note': 'إذن التسليم',
}
