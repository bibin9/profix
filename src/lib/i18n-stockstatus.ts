/** Arabic for BRD v1.3, BR-89 (Item Stock Status report) and BR-94 (Backordered and On order on sales order lines). */
export const STOCKSTATUS_AR: Record<string, string> = {
  'Item Stock Status': 'حالة مخزون الأصناف',
  'Stock Status': 'حالة المخزون',
  'Six stock figures per item and warehouse: on hand, committed, available, back order, in transit and on order, with totals per item.':
    'ستة أرقام مخزون لكل صنف ومستودع: المتوفر فعلياً، والملتزم به، والمتاح، والطلبات المؤجلة، وقيد النقل، وقيد الطلب، مع مجموع لكل صنف.',
  'Current stock (live). Committed = sold on open sales orders and not yet delivered, in stock or not. Available = on hand − committed, never below 0. Back order = the part of committed that stock does not cover. In transit = dispatched on transfers to this warehouse, not yet received. On order = still to come on purchase orders not cancelled or fully received. Click a figure to see the documents behind it. A total sets free stock in one warehouse against orders for the same item in another.':
    'المخزون الحالي (مباشر). الملتزم به = المباع على أوامر البيع المفتوحة ولم يُسلَّم بعد، سواء كان في المخزون أم لا. المتاح = المتوفر فعلياً − الملتزم به، ولا يقل عن 0. الطلبات المؤجلة = الجزء من الملتزم به الذي لا يغطيه المخزون. قيد النقل = ما أُرسل بتحويلات إلى هذا المستودع ولم يُستلم بعد. قيد الطلب = ما زال قادماً على أوامر شراء غير ملغاة أو غير مستلمة بالكامل. انقر على رقم لعرض المستندات وراءه. يُقابل الإجمالي بين المخزون الحر في مستودع والطلبات على الصنف نفسه في مستودع آخر.',
  'The total sets free stock in one warehouse against orders in another. {n} still needs a transfer to the warehouse that is short.':
    'يُقابل الإجمالي بين المخزون الحر في مستودع والطلبات في مستودع آخر. ما زال يلزم تحويل {n} إلى المستودع الذي ينقصه المخزون.',
  'No stock, orders or transfers for this selection.': 'لا يوجد مخزون أو أوامر أو تحويلات لهذا الاختيار.',
  'Committed': 'ملتزم به',
  'Back order': 'طلبات مؤجلة',
  'In transit': 'قيد النقل',
  'On order': 'قيد الطلب',
  'Backordered': 'مؤجل',
  'In the warehouse now (stock ledger). Click to open the item.': 'في المستودع الآن (سجل المخزون). انقر لفتح الصنف.',
  // 25 Dec: stock figures are never shown below zero
  'In the warehouse now (stock ledger). Never below 0. Click to open the item.': 'في المستودع الآن (سجل المخزون). لا يقل عن 0. انقر لفتح الصنف.',
  '{n} delivered before receipt': '{n} سُلّم قبل الاستلام',
  'Delivered before receipt': 'سُلّم قبل الاستلام',
  'short by {n}': 'ينقص {n}',
  'Available = on hand − reserved for confirmed sales orders, never below 0; what orders need beyond it is shown as back-ordered. Suggested quantity brings available to 2× reorder level, rounded up to a carton of 10. Current stock (live).':
    'المتاح = الموجود − المحجوز لأوامر البيع المؤكدة، ولا يقل عن 0؛ وما تحتاجه الأوامر فوق ذلك يظهر كطلبات مؤجلة. الكمية المقترحة ترفع المتاح إلى ضعف حد إعادة الطلب، مقربة إلى أعلى لكرتونة من 10. المخزون الحالي (مباشر).',
  'Sold on open sales orders and not yet delivered, in stock or not': 'مباع على أوامر البيع المفتوحة ولم يُسلَّم بعد، سواء كان في المخزون أم لا',
  'On hand less Committed. Never below 0': 'المتوفر فعلياً ناقص الملتزم به. لا يقل عن 0',
  'The part of Committed that stock does not cover': 'الجزء من الملتزم به الذي لا يغطيه المخزون',
  'Dispatched on transfers to this warehouse and not yet received': 'أُرسل بتحويلات إلى هذا المستودع ولم يُستلم بعد',
  'Still to come into this warehouse on purchase orders not cancelled or fully received': 'ما زال قادماً إلى هذا المستودع على أوامر شراء غير ملغاة أو غير مستلمة بالكامل',
  'Open the item': 'فتح الصنف',
  'Show the documents behind this figure': 'عرض المستندات وراء هذا الرقم',
  'Sold on these open sales orders and not yet delivered.': 'مباع على أوامر البيع المفتوحة هذه ولم يُسلَّم بعد.',
  'The part of these open sales orders that stock does not cover.': 'الجزء من أوامر البيع المفتوحة هذه الذي لا يغطيه المخزون.',
  'Dispatched to this warehouse on these transfers and not yet received.': 'أُرسل إلى هذا المستودع بهذه التحويلات ولم يُستلم بعد.',
  'Still to come into this warehouse on these purchase orders.': 'ما زال قادماً إلى هذا المستودع على أوامر الشراء هذه.',
  'Nothing at the moment.': 'لا شيء حالياً.',
  '{n} of this line is not covered by stock in {wh}. The order is saved; this part waits on Back Orders and is filled first when stock arrives.':
    '{n} من هذا السطر لا يغطيه المخزون في {wh}. يُحفظ الأمر؛ ينتظر هذا الجزء في الطلبات المؤجلة ويُلبّى أولاً عند وصول المخزون.',
  'On hand, committed, available, back order, in transit and on order per item.': 'المتوفر والملتزم به والمتاح والمؤجل وقيد النقل وقيد الطلب لكل صنف.',
  'Six stock figures per item and warehouse, with totals per item: on hand, committed, available, back order, in transit and on order.':
    'ستة أرقام مخزون لكل صنف ومستودع، مع مجموع لكل صنف: المتوفر فعلياً، والملتزم به، والمتاح، والطلبات المؤجلة، وقيد النقل، وقيد الطلب.',
  'Committed is everything sold on open sales orders and not yet delivered, in stock or not. Available is on hand less committed, never below 0. Back order is the part of committed that stock does not cover.':
    'الملتزم به هو كل ما بيع على أوامر البيع المفتوحة ولم يُسلَّم بعد، سواء كان في المخزون أم لا. المتاح هو المتوفر فعلياً ناقص الملتزم به، ولا يقل عن 0. الطلبات المؤجلة هي الجزء من الملتزم به الذي لا يغطيه المخزون.',
  'In transit is dispatched on transfers to the warehouse and not yet received. On order is still to come on purchase orders that are not cancelled or fully received.':
    'قيد النقل هو ما أُرسل بتحويلات إلى المستودع ولم يُستلم بعد. قيد الطلب هو ما زال قادماً على أوامر شراء غير ملغاة أو غير مستلمة بالكامل.',
  "The report opens grouped by item, so the group row is the item's total across warehouses. Pick another grouping in Group by.":
    'يُفتح التقرير مجمّعاً حسب الصنف، فيكون صف المجموعة هو مجموع الصنف في كل المستودعات. اختر تجميعاً آخر من "تجميع حسب".',
  'Click a figure to see the documents behind it in a side panel, then click a document number to open it.':
    'انقر على رقم لعرض المستندات وراءه في لوحة جانبية، ثم انقر على رقم مستند لفتحه.',
  'The panel lists each sales order, transfer or purchase order with its quantity; they add up to the figure.':
    'تعرض اللوحة كل أمر بيع أو تحويل أو أمر شراء مع كميته؛ ومجموعها يساوي الرقم.',
  'For each item and warehouse: what is on hand, what is sold on open sales orders and not yet delivered (committed), what is free (available, never below 0), the part of it stock does not cover (back order), what is on the way on transfers (in transit) and what is coming on purchase orders (on order).':
    'لكل صنف ومستودع: المتوفر فعلياً، وما بيع على أوامر البيع المفتوحة ولم يُسلَّم بعد (الملتزم به)، والحر (المتاح، لا يقل عن 0)، والجزء منه الذي لا يغطيه المخزون (الطلبات المؤجلة)، وما في الطريق بالتحويلات (قيد النقل)، وما هو قادم على أوامر الشراء (قيد الطلب).',
  'Click a figure such as Back order or On order to see the sales orders, transfers or purchase orders behind it, and open one from there.':
    'انقر على رقم مثل الطلبات المؤجلة أو قيد الطلب لعرض أوامر البيع أو التحويلات أو أوامر الشراء وراءه، وافتح أياً منها من هناك.',
  'Stock that has left one warehouse and not yet arrived at the other.': 'مخزون غادر مستودعاً ولم يصل إلى المستودع الآخر بعد.',
}
