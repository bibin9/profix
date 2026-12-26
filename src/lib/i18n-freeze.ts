/** Arabic for ratings beside customers and suppliers, the best supplier, and customers frozen for not paying (26 Dec). */
export const FREEZE_AR: Record<string, string> = {
  'Frozen': 'مجمّد', 'Freeze': 'تجميد', 'Unlock': 'إلغاء التجميد', 'Keep frozen': 'إبقاء التجميد', 'Ask to unlock': 'طلب إلغاء التجميد', 'Send request': 'إرسال الطلب',
  'Poor payer: take payment first': 'دافع ضعيف: خذ الدفعة أولاً', 'Watch: collect what is overdue first': 'انتبه: حصّل المتأخر أولاً', 'Very good customer': 'عميل جيد جداً', 'Not rated yet': 'لم يُقيّم بعد',
  '{name} is frozen: no new sales until they are unlocked.': '{name} مجمّد: لا مبيعات جديدة حتى يُلغى التجميد.', '{name} is unlocked until {date}.': 'أُلغي تجميد {name} حتى {date}.',
  'Asked to unlock {name}. An administrator or Finance is told.': 'تم طلب إلغاء تجميد {name}. أُبلغ المسؤول أو المالية.', '{name} stays frozen. The person who asked is told.': 'يبقى {name} مجمّداً. أُبلغ من طلب ذلك.',
  'Freeze {name}?': 'تجميد {name}؟', 'Unlock {name}': 'إلغاء تجميد {name}', 'Unlock {name}?': 'إلغاء تجميد {name}؟', 'Ask to unlock {name}': 'طلب إلغاء تجميد {name}', 'Keep {name} frozen': 'إبقاء {name} مجمّداً',
  'No new sales order, delivery note or invoice can be saved for them until an administrator or Finance unlocks them.': 'لا يمكن حفظ أمر بيع أو إذن تسليم أو فاتورة جديدة لهم حتى يلغي المسؤول أو المالية التجميد.',
  '{name} asked on {date}: {reason}': 'طلب {name} في {date}: {reason}', '{name} asked to unlock on {date}. Waiting for an administrator or Finance.': 'طلب {name} إلغاء التجميد في {date}. بانتظار المسؤول أو المالية.',
  'e.g. Cheque returned': 'مثال: شيك مرتجع', 'e.g. Wait until the cheque clears': 'مثال: انتظر حتى يُصرف الشيك', 'e.g. Cheque received, clears on Sunday': 'مثال: استُلم الشيك ويُصرف يوم الأحد',
  'Unlocked until': 'التجميد ملغى حتى', 'After this day they are frozen again if the money is still not paid.': 'بعد هذا اليوم يُجمّدون من جديد إذا لم يُدفع المبلغ.',
  'On stop after a final notice.': 'موقوف بعد إشعار نهائي.', 'A new order waits for Finance to release it.': 'أي أمر جديد ينتظر إفراج المالية عنه.',
  'Unlocked until {date} by {name}: {reason}': 'أُلغي التجميد حتى {date} بواسطة {name}: {reason}', 'Customer frozen: no new sales.': 'العميل مجمّد: لا مبيعات جديدة.',
  'You can still quote; the sales order waits until they are unlocked.': 'يمكنك إصدار عرض سعر؛ وينتظر أمر البيع حتى يُلغى التجميد.', 'This customer is frozen. Unlock them first.': 'هذا العميل مجمّد. ألغِ التجميد أولاً.',
  'Frozen by {name} on {date}: {reason}': 'جمّده {name} في {date}: {reason}', '{no} is {days} days past its due date. {amt} has been unpaid for {n} days or more.': 'مضى على استحقاق {no} {days} يوماً. مبلغ {amt} غير مدفوع منذ {n} يوماً أو أكثر.',
  'last price {amt}': 'آخر سعر {amt}', 'best for {n} of {all} items': 'الأفضل لعدد {n} من {all} أصناف', 'rated {grade}': 'التقييم {grade}', 'Best supplier for this order: {why}': 'أفضل مورد لهذا الأمر: {why}', 'Suggested': 'المقترح', 'Use them': 'اختيارهم',
  'Frozen customers': 'العملاء المجمّدون', 'No new sales until they pay or are unlocked.': 'لا مبيعات جديدة حتى يدفعوا أو يُلغى التجميد.', 'Asked to unlock': 'طُلب إلغاء التجميد',
  'Freeze after (days past due)': 'التجميد بعد (أيام بعد الاستحقاق)', 'Blank: the company setting. 0: never.': 'فارغ: إعداد الشركة. 0: أبداً.', 'Blank: the company setting, {n} days. 0: never.': 'فارغ: إعداد الشركة، {n} يوماً. 0: أبداً.', 'Blank: the company setting, off. 0: never.': 'فارغ: إعداد الشركة، متوقف. 0: أبداً.',
  'An administrator or Finance sets this.': 'يحدده المسؤول أو المالية.', "Freeze customers who don't pay": 'تجميد العملاء الذين لا يدفعون', 'Days past due before a customer is frozen': 'أيام بعد الاستحقاق قبل تجميد العميل', 'days (off)': 'أيام (متوقف)',
  'Days an invoice may stay unpaid after its due date. From that day the customer is frozen: no new sales order, delivery note or invoice until they pay, or until an administrator or Finance unlocks them. The credit period stays as it is. 0 = off. A customer can have a number of their own on their form.':
    'الأيام التي يمكن أن تبقى فيها الفاتورة غير مدفوعة بعد استحقاقها. من ذلك اليوم يُجمّد العميل: لا أمر بيع أو إذن تسليم أو فاتورة جديدة حتى يدفع أو يلغي المسؤول أو المالية التجميد. تبقى فترة الائتمان كما هي. 0 = متوقف. يمكن أن يكون للعميل رقم خاص به في نموذجه.',
  'Saved. A customer with an invoice {n} days past its due date is now frozen by itself.': 'تم الحفظ. يُجمّد الآن تلقائياً كل عميل لديه فاتورة مضى على استحقاقها {n} يوماً.', 'Saved. Customers are no longer frozen by themselves.': 'تم الحفظ. لم يعد العملاء يُجمّدون تلقائياً.',
  'Unlocked': 'أُلغي التجميد', 'Kept frozen': 'أُبقي مجمّداً',
}
