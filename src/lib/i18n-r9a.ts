/** Round 9 (UAT retest as Owner, Arabic): Home's Needs attention lines as whole sentences, the Report library's subtitle,
 *  the stepper's "this one", role names, the discard question and the "Can't delete" note. An entry already in AR wins. */
export const R9A_AR: Record<string, string> = {
  '{amount} past due. Oldest: {no}, {days}.': '{amount} متأخرة السداد. الأقدم: {no}، منذ {days}.',
  'Oldest: {no}, {days}.': 'الأقدم: {no}، منذ {days}.',
  '{items}. Most short: {sku}.': '{items}. الأكثر عجزًا: {sku}.',
  '{amount} to pay.': '{amount} للدفع.',
  '{n} past the expected date.': '{n} تجاوزت التاريخ المتوقع.',
  '{items} below reorder level, counted once in each branch': '{items} تحت حد إعادة الطلب، يُحسب الصنف مرة في كل فرع',
  'Every report, grouped by the business question it answers. Star the ones you use; recently opened reports are kept on the right.':
    'كل التقارير، مجمّعة حسب سؤال العمل الذي تجيب عنه. ضع نجمة على التقارير التي تستخدمها؛ وتبقى التقارير التي فتحتها مؤخرًا في العمود الجانبي.',
  'this one': 'هذا المستند',
  'This entry has not been saved. Closing it now loses what you typed. Press Esc again to discard.':
    'لم يُحفظ هذا الإدخال. إغلاقه الآن يُفقد ما كتبته. اضغط Esc مرة أخرى للتجاهل.',
  'This entry has not been saved. Closing it now loses what you typed. Choose Discard to close it, or Keep editing to go back to it.':
    'لم يُحفظ هذا الإدخال. إغلاقه الآن يُفقد ما كتبته. اختر «تجاهل» لإغلاقه، أو «متابعة التعديل» للعودة إليه.',
}

/** A role's name on screen (display only; the stored name is unchanged). "Owner" as a role is the company's owner. */
export const R9A_ROLE_AR: Record<string, string> = {
  Owner: 'المالك', Sales: 'المبيعات', 'Finance Manager': 'مدير المالية', 'Warehouse Supervisor': 'مشرف المستودع',
  'HR & Payroll Officer': 'مسؤول الموارد البشرية والرواتب', 'Branch Manager': 'مدير الفرع', Purchaser: 'مسؤول المشتريات',
  'User Administrator': 'مسؤول المستخدمين',
}

/** Counted phrases of Home's Needs attention (one, two, 3 to 10, 11 and up), as COUNT_AR. */
export const R9A_COUNT_AR: Record<string, { one: string; two: string; few: string; many: string }> = {
  'overdue invoice': { one: 'فاتورة متأخرة واحدة', two: 'فاتورتان متأخرتان', few: '{n} فواتير متأخرة', many: '{n} فاتورة متأخرة' },
  'bank or cash account below zero': { one: 'حساب بنكي أو نقدي واحد تحت الصفر', two: 'حسابان بنكيان أو نقديان تحت الصفر', few: '{n} حسابات بنكية ونقدية تحت الصفر', many: '{n} حساباً بنكياً ونقدياً تحت الصفر' },
  'supplier bill due': { one: 'فاتورة مورّد واحدة مستحقة', two: 'فاتورتا مورّد مستحقتان', few: '{n} فواتير موردين مستحقة', many: '{n} فاتورة مورّد مستحقة' },
  'location below reorder level': { one: 'موقع واحد تحت حد إعادة الطلب', two: 'موقعان تحت حد إعادة الطلب', few: '{n} مواقع تحت حد إعادة الطلب', many: '{n} موقعاً تحت حد إعادة الطلب' },
  'transfer still in transit': { one: 'تحويل واحد لا يزال في الطريق', two: 'تحويلان لا يزالان في الطريق', few: '{n} تحويلات لا تزال في الطريق', many: '{n} تحويلاً لا يزال في الطريق' },
  'purchase order to receive': { one: 'أمر شراء واحد للاستلام', two: 'أمرا شراء للاستلام', few: '{n} أوامر شراء للاستلام', many: '{n} أمر شراء للاستلام' },
  'sales order to deliver': { one: 'أمر بيع واحد للتسليم', two: 'أمرا بيع للتسليم', few: '{n} أوامر بيع للتسليم', many: '{n} أمر بيع للتسليم' },
  'order on credit hold': { one: 'طلب واحد موقوف ائتمانياً', two: 'طلبان موقوفان ائتمانياً', few: '{n} طلبات موقوفة ائتمانياً', many: '{n} طلباً موقوفاً ائتمانياً' },
  'approval waiting for you': { one: 'موافقة واحدة بانتظارك', two: 'موافقتان بانتظارك', few: '{n} موافقات بانتظارك', many: '{n} موافقة بانتظارك' },
  'document expiring': { one: 'مستند واحد قارب على الانتهاء', two: 'مستندان قاربا على الانتهاء', few: '{n} مستندات قاربت على الانتهاء', many: '{n} مستنداً قارب على الانتهاء' },
  'leave request to review': { one: 'طلب إجازة واحد للمراجعة', two: 'طلبا إجازة للمراجعة', few: '{n} طلبات إجازة للمراجعة', many: '{n} طلب إجازة للمراجعة' },
}
