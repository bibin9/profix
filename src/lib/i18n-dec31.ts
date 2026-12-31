/** Arabic for manufacturing on the server, the shift roster and custom fields (31 Dec). */
export const DEC31_AR: Record<string, string> = {
  // the steps and records in a document's history
  'Made default': 'جُعلت الأساسية', 'Materials requested': 'طُلبت المواد', 'Produced': 'تم التصنيع', 'Materials sent': 'أُرسلت المواد',
  'bill of materials': 'قائمة المواد', 'work order': 'أمر العمل', 'subcontract order': 'أمر التصنيع لدى الغير', 'Subcontract': 'تصنيع لدى الغير',
  'Shift roster': 'جدول المناوبات', 'Custom field': 'حقل مخصص', 'Custom field values': 'قيم الحقول المخصصة',
  // bills of materials and work orders
  '{no} is now the default for {sku}.': 'أصبحت {no} القائمة الأساسية للصنف {sku}.', 'Bill of materials saved.': 'تم حفظ قائمة المواد.',
  'Add component': 'إضافة مكوّن', 'Add operation': 'إضافة عملية',
  '{q} × {sku} made and received into {wh}.': 'تم تصنيع {q} × {sku} واستلامها في {wh}.', '{no} cancelled.': 'تم إلغاء {no}.', '{no} closed at {n}.': 'أُغلق {no} عند {n}.', '{no} submitted.': 'تم تقديم {no}.',
  'Material request raised for the shortages.': 'تم إنشاء طلب مواد للنواقص.', 'Material requests raised for the shortages.': 'تم إنشاء طلبات مواد للنواقص.', 'Request all shortages': 'طلب جميع النواقص', 'Request again': 'طلب مرة أخرى',
  'Materials for the {n} still to make': 'المواد للكمية المتبقية للتصنيع ({n})', 'Materials requested:': 'المواد المطلوبة:', 'Up to {n}': 'حتى {n}', 'Not enough materials for this quantity': 'المواد لا تكفي لهذه الكمية',
  'Book {n} made': 'تسجيل تصنيع {n}', 'made': 'مصنّعة', 'made at {cost} each': 'صُنعت بتكلفة {cost} للوحدة', 'QC passed': 'اجتازت فحص الجودة', 'QC failed': 'لم تجتز فحص الجودة',
  'Work order saved as a draft. Submit it to start.': 'حُفظ أمر العمل كمسودة. قدّمه للبدء.', 'In process': 'قيد التصنيع', 'Partly fulfilled': 'منفّذ جزئياً',
  'Made in the last 30 days': 'المصنّع خلال آخر 30 يوماً', 'At cost': 'بالتكلفة', 'Units': 'وحدات',
  'Work order not found.': 'أمر العمل غير موجود.', 'Choose an active bill of materials.': 'اختر قائمة مواد نشطة.', 'Enter a whole quantity to make.': 'أدخل كمية صحيحة للتصنيع.', 'Draft changed': 'عُدّلت المسودة',
  'Nothing is short: all materials are in stock.': 'لا نواقص: جميع المواد متوفرة في المخزون.', 'What is short is already requested.': 'النواقص مطلوبة بالفعل.',
  // subcontracting
  "Enter the subcontractor's charge per unit.": 'أدخل أجر المقاول من الباطن لكل وحدة.', 'Send the materials first.': 'أرسل المواد أولاً.',
  'Subcontract order saved as a draft. Submit it, then send the materials.': 'حُفظ أمر التصنيع لدى الغير كمسودة. قدّمه ثم أرسل المواد.',
  'At subcontractors': 'لدى المقاولين من الباطن', 'orders with them now': 'أوامر لديهم الآن', '{amount} of our stock with them': '{amount} من مخزوننا لديهم',
  'Item to make (bill of materials)': 'الصنف المطلوب تصنيعه (قائمة المواد)', 'Our warehouse': 'مستودعنا', 'Expected back': 'تاريخ العودة المتوقع', 'Their charge per unit (AED)': 'أجرهم لكل وحدة (درهم)', 'Waiting to send': 'بانتظار الإرسال', 'Work not billed': 'أعمال غير مفوترة',
  'Not enough in stock to send: {list}. Buy or transfer them first.': 'المخزون لا يكفي للإرسال: {list}. اشترِها أو انقلها أولاً.',
  '{no} submitted. Send the materials next.': 'تم تقديم {no}. أرسل المواد الآن.', 'Send materials': 'إرسال المواد', 'Materials sent to {name}. They are still your stock.': 'أُرسلت المواد إلى {name}. ما زالت ضمن مخزونك.',
  'Finished units received': 'الوحدات الجاهزة المستلمة', 'Receive finished goods': 'استلام البضاعة الجاهزة', 'Finished goods received at material plus service cost.': 'استُلمت البضاعة الجاهزة بتكلفة المواد مع أجر العمل.',
  'Subcontractor bill booked for the work.': 'سُجّلت فاتورة المقاول من الباطن عن العمل.', 'Close and take the rest back': 'إغلاق وإرجاع الباقي', '{no} closed. Materials not used came back to your warehouse.': 'أُغلق {no}. عادت المواد غير المستخدمة إلى مستودعك.',
  'Subcontract order cancelled.': 'أُلغي أمر التصنيع لدى الغير.', 'No subcontract orders yet.': 'لا توجد أوامر تصنيع لدى الغير بعد.',
  // shift roster
  'Morning': 'صباحية', 'Evening': 'مسائية', 'Office': 'مكتبية', 'Copy this week to next week': 'نسخ هذا الأسبوع إلى الأسبوع التالي', 'Roster copied to the week of {day}.': 'نُسخ الجدول إلى أسبوع {day}.', '{n} shifts left out: on leave.': 'استُبعدت {n} مناوبات بسبب الإجازات.',
  'Not joined': 'لم يلتحق بعد', 'No employees in your branches.': 'لا يوجد موظفون في فروعك.',
  // custom fields
  '{name} added.': 'تمت إضافة {name}.', 'Field removed.': 'تمت إزالة الحقل.', 'Remove {name}?': 'إزالة {name}؟', 'Records filled in: {n}. What was filled in is removed with it.': 'السجلات المعبأة: {n}. ستُزال القيم المعبأة معه.',
  'Add field': 'إضافة حقل', 'Show in list': 'إظهار في القائمة',
  // help: questions
  'How do I make or assemble an item from its components?': 'كيف أصنع أو أجمّع صنفاً من مكوناته؟',
  'Save its recipe once as a bill of materials. Then raise a work order for each batch: submitting it starts it, and booking the production takes the components out of stock and brings the finished goods in.': 'احفظ وصفته مرة واحدة كقائمة مواد. ثم أنشئ أمر عمل لكل دفعة: التقديم يبدأه، وتسجيل الإنتاج يخرج المكونات من المخزون ويدخل البضاعة الجاهزة.',
  'Why can I not book the production of a work order?': 'لماذا لا أستطيع تسجيل إنتاج أمر العمل؟',
  'Submit the order first: a draft cannot be made. If it is submitted, the components in its warehouse are not enough. Click Request missing materials, or book the smaller quantity they are enough for.': 'قدّم الأمر أولاً: لا يمكن تصنيع مسودة. وإذا كان مقدّماً فالمكونات في مستودعه لا تكفي. اضغط طلب المواد الناقصة، أو سجّل الكمية الأقل التي تكفيها.',
  'How do I add my own field to a customer, item or order?': 'كيف أضيف حقلاً خاصاً بي إلى عميل أو صنف أو طلب؟',
  'The Owner adds it once in Settings › Custom Fields. It then shows under More details on every record of that kind.': 'يضيفه المالك مرة واحدة في الإعدادات › الحقول المخصصة. ثم يظهر ضمن مزيد من التفاصيل في كل سجل من هذا النوع.',
}
