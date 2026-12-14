/** Round 8 (issues and small fixes): Arabic for the new words on screen. */
export const R8_AR: Record<string, string> = {
  // round 9 (r9-b): Home's transfers still in transit, and a purchase order line with a service item
  'dispatched today': 'شُحنت اليوم',
  'partly received': 'مستلمة جزئياً',
  "{sku} is a service or non-stock item. A purchase order takes stock items only: put it on the supplier's bill.": '{sku} خدمة أو صنف غير مخزني. يقبل أمر الشراء الأصناف المخزنية فقط: أضِفه إلى فاتورة المورد.',
  "Remove {skus} to save this purchase order: it takes stock items only. Put services and non-stock items on the supplier's bill.": 'احذف {skus} لحفظ أمر الشراء هذا: فهو يقبل الأصناف المخزنية فقط. أضِف الخدمات والأصناف غير المخزنية إلى فاتورة المورد.',
  // a pressed button while the server works on it
  'Working…': 'جارٍ التنفيذ…',
  'Deleting…': 'جارٍ الحذف…',
  // a new entry on a list master (cost centre, unit, ...), as the other masters say it
  '{kind} {name} created.': 'تم إنشاء {kind} {name}.',
  // history of a document: field names and status codes in words
  'To warehouse': 'إلى المستودع',
  'From warehouse': 'من المستودع',
  'Return warehouse': 'مستودع المرتجعات',
  'Partly invoiced': 'مفوترة جزئياً',
  'Invoiced': 'مفوترة',
  'Partly billed': 'مفوترة جزئياً',
  'Partly dispatched': 'مشحونة جزئياً',
  // item 10: purchase order panel leftovers
  'Find items': 'البحث عن الأصناف',
  'Receive with {n} other order(s)': 'استلام مع طلبات أخرى ({n})',
  '+ New {kind}…': '+ إضافة {kind}…',
  // item 14: report screens read aloud (screen readers) in Arabic too
  'Clear dates': 'مسح التواريخ',
  'Condition': 'الشرط',
  'Find a field': 'البحث عن حقل',
  'Find a report': 'البحث عن تقرير',
  'Layout': 'التخطيط',
  'Month to copy': 'الشهر المراد نسخه',
  'Months': 'الأشهر',
  'Opening and closing quantities': 'الكميات الافتتاحية والختامية',
  'Owner visual reports': 'التقارير المرئية للمالك',
  'Raise by percent': 'الزيادة بنسبة مئوية',
  'Report filters': 'عوامل تصفية التقرير',
  'Report settings': 'إعدادات التقرير',
  'Revenue mix': 'مزيج الإيرادات',
  'How to total': 'طريقة الإجمالي',
  'Sort high first': 'ترتيب من الأعلى',
  'Sort low first': 'ترتيب من الأدنى',
  'target': 'المستهدف',
}

/** Round 8 item 12: counted nouns, as COUNT_AR ("1 unit", "2 units"); an entry already in COUNT_AR wins. */
export const R8_COUNT_AR: Record<string, { one: string; two: string; few: string; many: string }> = {
  unit: { one: 'وحدة واحدة', two: 'وحدتان', few: '{n} وحدات', many: '{n} وحدة' },
  'matching row': { one: 'صف مطابق واحد', two: 'صفان مطابقان', few: '{n} صفوف مطابقة', many: '{n} صفاً مطابقاً' },
}
