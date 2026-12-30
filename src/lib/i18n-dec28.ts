/** Arabic for the 28 Dec sales review: order against quotation, what is invoiced and left, advances in the registers, what a
 *  form needs before Save, and the words the review found still in English on the item page and lists. */
export const DEC28_AR: Record<string, string> = {
  'This order differs from quotation {no}': 'يختلف هذا الأمر عن عرض السعر {no}',
  'This invoice differs from sales order {no}': 'تختلف هذه الفاتورة عن أمر البيع {no}',
  'Discount on the whole document': 'خصم على المستند بالكامل', '{a} to {b}': 'من {a} إلى {b}',
  'price {a} to {b}': 'السعر من {a} إلى {b}', 'quantity {a} to {b}': 'الكمية من {a} إلى {b}',
  'added, quantity {n}': 'أُضيف، الكمية {n}', 'left out, quantity {n}': 'لم يُدرج، الكمية {n}',
  'Net (before VAT): {a} to {b}, {d}': 'الصافي (قبل الضريبة): من {a} إلى {b}، {d}', '{n} more': 'زيادة {n}', '{n} less': 'نقص {n}',
  'Invoiced so far': 'المفوتر حتى الآن', 'Left to invoice (before VAT)': 'المتبقي للفوترة (قبل الضريبة)',
  'Billed so far': 'المفوتر حتى الآن', 'Left to bill (before VAT)': 'المتبقي للفوترة (قبل الضريبة)', 'Remaining (before VAT)': 'المتبقي (قبل الضريبة)',
  'Customer advance': 'دفعة مقدمة من عميل', 'Customer advances': 'الدفعات المقدمة من العملاء', 'Supplier advance': 'دفعة مقدمة لمورد', 'Supplier advances': 'الدفعات المقدمة للموردين',
  'Unallocated': 'غير مخصصة', 'Partly allocated': 'مخصصة جزئياً', 'Allocated': 'مخصصة',
  'Received or settled on an invoice counts receipts, customer advances set against it and credit notes.': 'المقبوض أو المسدد على الفاتورة يشمل سندات القبض والدفعات المقدمة المطبقة عليها وإشعارات الدائن.',
  'Paid or settled on a bill counts payments and supplier advances set against it.': 'المدفوع أو المسدد على الفاتورة يشمل الدفعات والدفعات المقدمة للمورد المطبقة عليها.',
  'Advances of {amt} received from customers are listed under Customer Advances.': 'الدفعات المقدمة المستلمة من العملاء بقيمة {amt} مدرجة في الدفعات المقدمة من العملاء.',
  'Advances of {amt} paid to suppliers are listed under Supplier Advances.': 'الدفعات المقدمة للموردين بقيمة {amt} مدرجة في الدفعات المقدمة للموردين.',
  'Open customer advances': 'فتح الدفعات المقدمة من العملاء', 'Open supplier advances': 'فتح الدفعات المقدمة للموردين',
  'Add {what} to save.': 'أضف {what} للحفظ.', '{a} and {b}': '{a} و{b}', ', ': '، ',
  'a supplier': 'مورداً', 'an enquiry': 'استفساراً', 'what they need': 'ما يحتاجه العميل', 'an amount': 'مبلغاً', 'a quantity to return': 'كمية للإرجاع',
  'Margin at list': 'الهامش على سعر القائمة', 'Purchased': 'مُشترى', 'Stock tracked': 'يُتابع مخزونه', 'Not stocked': 'غير مخزّن هنا', 'No price': 'بدون سعر',
  'Start transfer': 'بدء تحويل', 'Transfer to {wh}': 'تحويل إلى {wh}', 'Create purchase order': 'إنشاء أمر شراء', 'Unit {u}': 'الوحدة {u}', 'Barcode {b}': 'الباركود {b}', 'Origin {c}': 'المنشأ {c}',
  'Buying': 'الشراء', 'Selling': 'البيع', '{a} available, {b} committed': '{a} متاح، {b} محجوز', 'Reorder level {n}': 'حد إعادة الطلب {n}',
  'Edited': 'معدّل', 'Skip to content': 'انتقل إلى المحتوى', 'type': 'نوع', 'types': 'أنواع',
  'No other location has free stock: what it holds is reserved for orders': 'لا يوجد مخزون متاح في موقع آخر: الموجود محجوز للأوامر',
  'No returns yet. Open an invoice and choose Return goods.': 'لا توجد مرتجعات بعد. افتح فاتورة واختر إرجاع البضاعة.',
  '{what} {n} of {total}': '{what} {n} من {total}', 'Previous {what}': '{what}: السابق', 'Next {what}': '{what}: التالي', 'Edit {what}': 'تعديل {what}',
  // 30 Dec: more than one barcode for one unit
  '+ Another barcode': '+ باركود آخر', '+{n} more': '+{n} أخرى', 'Barcodes of {uom}': 'باركودات {uom}', 'Another barcode': 'باركود آخر', 'Remove barcode {code}': 'إزالة الباركود {code}', 'Done': 'تم', 'Type or scan': 'اكتب أو امسح',
  'The same {uom} can carry another barcode, such as in new packing. Scanning any of these picks one {uom}.': 'قد تحمل {uom} نفسها باركوداً آخر، مثلاً في عبوة جديدة. مسح أي منها يختار {uom} واحدة.',
  'A barcode has 4 to 40 letters, digits or dashes.': 'يتكون الباركود من 4 إلى 40 حرفاً أو رقماً أو شرطة.', '{code} is already on this item, for {uom}.': '{code} موجود بالفعل على هذا الصنف للوحدة {uom}.',
  '{code} already belongs to {sku}.': '{code} يخص بالفعل {sku}.', 'They are saved when you save the item.': 'تُحفظ عند حفظ الصنف.',
}
export const DEC28_COUNT_AR: Record<string, { one: string; two: string; few: string; many: string }> = {
  type: { one: 'نوع واحد', two: 'نوعان', few: '{n} أنواع', many: '{n} نوعاً' },
  'delivery note': { one: 'إذن تسليم واحد', two: 'إذنا تسليم', few: '{n} أذون تسليم', many: '{n} إذن تسليم' },
}
