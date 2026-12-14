/** Round 8 (issues and small fixes): Arabic for the new words on screen. */
export const R8_AR: Record<string, string> = {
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
}
