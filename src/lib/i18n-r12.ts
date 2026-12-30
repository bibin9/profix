/** Round 12 (UAT pass 19, 15 Dec): Arabic for the report help written for each report, the column and figure notes,
 *  the first-visit tip, the empty-page guidance, the ledger chart note and the screen-reader labels. An entry already
 *  in AR wins. */
export const R12_AR: Record<string, string> = {
  // help panel words
  'Words on this screen': 'مصطلحات هذه الشاشة',
  'Tips': 'نصائح',
  'Common mistakes': 'أخطاء شائعة',
  'Help for': 'مساعدة',
  'How to use this screen': 'كيفية استخدام هذه الشاشة',
  'Close help': 'إغلاق المساعدة',
  'Where this screen fits': 'موقع هذه الشاشة في سير العمل',
  'Full steps for this workflow': 'كل خطوات سير العمل هذا',
  'Keys on this screen': 'مفاتيح هذه الشاشة',
  'From any screen': 'من أي شاشة',
  'Keyboard shortcuts': 'اختصارات لوحة المفاتيح',
  'Open the full user manual': 'فتح دليل المستخدم الكامل',
  'Help for the field you are in (also Ctrl+/)': 'مساعدة للحقل الذي أنت فيه (أو Ctrl+/)',
  'Search the whole app (also Ctrl+K)': 'البحث في التطبيق كله (أو Ctrl+K)',
  'Move to a row and open it in the side panel': 'الانتقال إلى صف وفتحه في اللوحة الجانبية',
  'Explain the column heading or box you are on (also Ctrl+/)': 'شرح عنوان العمود أو المربع الذي أنت عليه (أو Ctrl+/)',
  'Close the side panel or this help': 'إغلاق اللوحة الجانبية أو هذه المساعدة',

  // help shared by every report
  'Read the report': 'قراءة التقرير',
  'Pick the branch and warehouse in the location picker at the top of the page. The chips under the filters show everything applied: click × on a chip to remove it, or Clear all.':
    'اختر الفرع والمستودع من محدد الموقع أعلى الصفحة. تعرض الشارات تحت عوامل التصفية كل ما تم تطبيقه: انقر × على شارة لإزالتها، أو مسح الكل.',
  'Change As of to see the figures on any earlier day.': 'غيّر "حتى تاريخ" لرؤية الأرقام في أي يوم سابق.',
  'Set From and To, or pick a Period such as Last 7 days, Last 30 days or This month.':
    'حدد "من" و"إلى"، أو اختر فترة مثل آخر 7 أيام أو آخر 30 يوماً أو هذا الشهر.',
  'A chip names the filter. Click the bar again, or × on the chip, to show every row.':
    'تظهر شارة باسم عامل التصفية. انقر على العمود مرة أخرى، أو × على الشارة، لعرض كل الصفوف.',
  'Point at a column heading with a dotted underline to read what it means. On a phone, press and hold the heading.':
    'أشر إلى عنوان عمود تحته خط منقط لقراءة معناه. على الهاتف، اضغط مطولاً على العنوان.',
  'Save, export or print': 'الحفظ أو التصدير أو الطباعة',
  'Click Columns to choose which columns show.': 'انقر الأعمدة لاختيار الأعمدة الظاهرة.',
  'Click Save view to keep these filters under a name; it appears in the Reports menu under Saved views.':
    'انقر حفظ العرض للاحتفاظ بعوامل التصفية هذه باسم؛ ويظهر في قائمة التقارير تحت العروض المحفوظة.',
  'Click Export and choose Excel, PDF, CSV or HTML, or Print to print it.':
    'انقر تصدير واختر Excel أو PDF أو CSV أو HTML، أو طباعة لطباعته.',

  // stock valuation
  'Quantity and value on hand at each location on the as-of date, valued at moving average cost.':
    'الكمية والقيمة الموجودة في كل موقع في تاريخ التقرير، مقيّمة بمتوسط التكلفة المتحرك.',
  'Narrow the list with Category, Brand, Stock group or SKU.': 'ضيّق القائمة حسب الفئة أو العلامة التجارية أو مجموعة المخزون أو الصنف.',
  'The Value by category chart shows where the money in stock sits. Click a bar or a slice of the Share of total donut to show only those rows in the table.':
    'يعرض مخطط "القيمة حسب الفئة" أين تتركز الأموال في المخزون. انقر على عمود أو على شريحة من مخطط "الحصة من الإجمالي" لعرض تلك الصفوف فقط في الجدول.',
  'Click a SKU to open the item: its stock at every location, its movements and its prices.':
    'انقر على رمز صنف لفتحه: مخزونه في كل موقع وحركاته وأسعاره.',
  'The value uses the cost method set in Company Profile: moving average, or first in, first out.':
    'تستخدم القيمة طريقة التكلفة المحددة في ملف الشركة: المتوسط المتحرك، أو الوارد أولاً صادر أولاً.',

  // stock ledger
  'Every posted stock movement in the date range, with the running balance at each SKU and warehouse. Use it to answer "where did this stock go?"':
    'كل حركة مخزون مرحّلة ضمن الفترة، مع الرصيد الجاري لكل صنف ومستودع. استخدمه للإجابة عن سؤال "أين ذهب هذا المخزون؟"',
  'Pick a SKU to follow one item. The Opening and closing quantity table beside the chart sums each SKU and warehouse.':
    'اختر صنفاً لتتبع صنف واحد. يجمع جدول الكمية الافتتاحية والختامية بجانب المخطط كل صنف ومستودع.',
  'The Quantity moved by type chart shows receipts, deliveries, transfers and returns. Click a bar or a slice of the Share of total donut to show only those rows in the table.':
    'يعرض مخطط "الكمية المنقولة حسب النوع" الاستلامات والتسليمات والتحويلات والمرتجعات. انقر على عمود أو على شريحة من مخطط "الحصة من الإجمالي" لعرض تلك الصفوف فقط في الجدول.',
  'When opening stock is far larger than the other movements, it is left out of the bars so they can be read. Click Show it to put it back.':
    'عندما يكون المخزون الافتتاحي أكبر بكثير من باقي الحركات، يُستبعد من الأعمدة حتى يمكن قراءتها. انقر "إظهاره" لإعادته.',
  'Click a document number such as INV-0005 or TRF-0042 to open what caused the movement.':
    'انقر على رقم مستند مثل INV-0005 أو TRF-0042 لفتح ما تسبب في الحركة.',
  'Balance is the quantity at that SKU and warehouse after each movement, so the last row of an item is its closing stock.':
    'الرصيد هو كمية ذلك الصنف في ذلك المستودع بعد كل حركة، لذا فآخر صف للصنف هو مخزونه الختامي.',

  // in transit
  'Transfers that have left one warehouse but are not yet fully received, plus transfers completed in the last 14 days.':
    'التحويلات التي غادرت مستودعاً ولم تُستلم بالكامل بعد، إضافة إلى التحويلات المكتملة خلال آخر 14 يوماً.',
  'The Outstanding quantity by destination chart shows which warehouse is still waiting for goods. Click a bar or a slice of the Share of total donut to show only those rows in the table.':
    'يعرض مخطط "الكمية المعلقة حسب الوجهة" أي مستودع لا يزال بانتظار البضاعة. انقر على عمود أو على شريحة من مخطط "الحصة من الإجمالي" لعرض تلك الصفوف فقط في الجدول.',
  'Days shows how long a transfer has been on the road. Chase the oldest first.': 'تبيّن الأيام مدة بقاء التحويل في الطريق. تابع الأقدم أولاً.',
  'Click a transfer number to open it and receive the goods.': 'انقر على رقم التحويل لفتحه واستلام البضاعة.',
  'Received quantities update this report straight away.': 'تُحدّث الكميات المستلمة هذا التقرير فوراً.',

  // low stock
  'Locations where available stock is below the reorder level, with stock at other locations to transfer from.':
    'المواقع التي يقل فيها المخزون المتاح عن حد إعادة الطلب، مع المخزون في المواقع الأخرى الذي يمكن التحويل منه.',
  'Available is on hand less what is reserved for confirmed sales orders. Suggested qty brings it to twice the reorder level, rounded up to a carton of 10.':
    'المتاح هو الموجود ناقص المحجوز لأوامر البيع المؤكدة. الكمية المقترحة ترفعه إلى ضعف حد إعادة الطلب، مقربة إلى أعلى لكرتونة من 10.',
  'Click Transfer to move stock from the location with the most to spare. The button shows only when another location has stock that is not reserved; otherwise the row says No stock elsewhere or Reserved elsewhere.':
    'انقر تحويل لنقل المخزون من الموقع الذي لديه أكبر فائض. يظهر الزر فقط عندما يكون لدى موقع آخر مخزون غير محجوز؛ وإلا يبيّن الصف "لا مخزون في مواقع أخرى" أو "محجوز في مواقع أخرى".',
  'The transfer opens with the item, quantity and both warehouses filled in.': 'يُفتح التحويل والصنف والكمية والمستودعان معبأة مسبقاً.',
  'Click Purchase to raise a purchase order, or Get quotes to ask two or more suppliers to price this and the other low items at that warehouse.':
    'انقر شراء لإنشاء أمر شراء، أو طلب عروض أسعار لتطلب من موردَين أو أكثر تسعير هذا الصنف وباقي الأصناف المنخفضة في ذلك المستودع.',

  // procurement status
  'Purchase order lines with ordered, received and outstanding quantities. Includes every open order plus orders raised in the date range.':
    'بنود أوامر الشراء مع الكميات المطلوبة والمستلمة والمعلقة. يشمل كل أمر مفتوح إضافة إلى الأوامر المنشأة ضمن الفترة.',
  'The Outstanding value by status chart shows how much is still to arrive, split into open, partly received and overdue. Click a bar or a slice of the Share of total donut to show only those rows in the table.':
    'يعرض مخطط "القيمة المعلقة حسب الحالة" ما لم يصل بعد، مقسماً إلى مفتوح ومستلم جزئياً ومتأخر. انقر على عمود أو على شريحة من مخطط "الحصة من الإجمالي" لعرض تلك الصفوف فقط في الجدول.',
  'Overdue means the expected date has passed and quantity is still outstanding. Click a PO number to open it and record what has arrived.':
    'متأخر يعني أن التاريخ المتوقع قد مضى ولا تزال هناك كمية معلقة. انقر على رقم أمر الشراء لفتحه وتسجيل ما وصل.',

  // receivables ageing
  'Unpaid customer invoices grouped by how far past their due date they are. Chase the oldest first.':
    'فواتير العملاء غير المدفوعة مجمعة حسب مدة تأخرها عن تاريخ الاستحقاق. تابع الأقدم أولاً.',
  "Due date is the invoice date plus the customer's credit days. Days overdue counts from the due date.":
    'تاريخ الاستحقاق هو تاريخ الفاتورة مضافاً إليه أيام ائتمان العميل. تُحسب أيام التأخر من تاريخ الاستحقاق.',
  'The Outstanding by age chart shows the balance in Current, 1–30, 31–60, 61–90 and over 90 days. Click a bar or a slice of the Share of total donut to show only those rows in the table.':
    'يعرض مخطط "المستحق حسب العمر" الرصيد في الحالي و1–30 و31–60 و61–90 وأكثر من 90 يوماً. انقر على عمود أو على شريحة من مخطط "الحصة من الإجمالي" لعرض تلك الصفوف فقط في الجدول.',
  'Click a customer name to see all their invoices, or an invoice number to record a payment.':
    'انقر على اسم العميل لرؤية كل فواتيره، أو على رقم الفاتورة لتسجيل دفعة.',
  'Balances include VAT. A payment is applied in full to the invoice it was recorded against.':
    'تشمل الأرصدة ضريبة القيمة المضافة. تُطبَّق الدفعة بالكامل على الفاتورة التي سُجلت عليها.',

  // stock ageing
  'How long current stock has been held at each location, split into age bands. Old stock ties up money: consider a discount or a transfer to a busier branch.':
    'مدة بقاء المخزون الحالي في كل موقع، مقسمة إلى فئات عمرية. المخزون القديم يجمّد المال: فكّر في خصم أو تحويل إلى فرع أنشط.',
  'Stock is aged first in, first out: what is on hand is matched to the most recent receipts, and each lot is aged from the day it came in.':
    'يُحسب عمر المخزون بطريقة الوارد أولاً صادر أولاً: تُطابق الكمية الموجودة مع أحدث الاستلامات، ويُحسب عمر كل دفعة من يوم ورودها.',
  'The Stock value by age chart shows how much money sits in each age band. Click a bar or a slice of the Share of total donut to show only those rows in the table.':
    'يعرض مخطط "قيمة المخزون حسب العمر" مقدار المال في كل فئة عمرية. انقر على عمود أو على شريحة من مخطط "الحصة من الإجمالي" لعرض تلك الصفوف فقط في الجدول.',

  // sales margin
  'Invoiced sales lines (tax invoices, less credit notes) in the date range with revenue, cost of goods sold and gross margin. Use it to see what really makes money.':
    'بنود المبيعات المفوترة (الفواتير الضريبية ناقص إشعارات الدائن) ضمن الفترة مع الإيرادات وتكلفة البضاعة المباعة وهامش الربح الإجمالي. استخدمه لترى ما الذي يحقق الربح فعلاً.',
  'Delivered sales lines in the date range with revenue, cost of goods sold and gross margin. Use it to see what really makes money.':
    'بنود المبيعات المسلّمة ضمن الفترة مع الإيرادات وتكلفة البضاعة المباعة وهامش الربح الإجمالي. استخدمه لترى ما الذي يحقق الربح فعلاً.',
  'Narrow it by Customer, Category, Brand, Stock group or SKU.': 'ضيّقه حسب العميل أو الفئة أو العلامة التجارية أو مجموعة المخزون أو الصنف.',
  'The Gross margin by category chart shows which categories earn the most. Click a bar or a slice of the Share of total donut to show only those rows in the table.':
    'يعرض مخطط "هامش الربح الإجمالي حسب الفئة" الفئات الأكثر ربحاً. انقر على عمود أو على شريحة من مخطط "الحصة من الإجمالي" لعرض تلك الصفوف فقط في الجدول.',
  'Credit notes show as minus lines under the invoice they reduce, so revenue and margin are net of returns. A line whose goods have not left the warehouse shows Not costed yet and is kept out of the margin.':
    'تظهر إشعارات الدائن كبنود سالبة تحت الفاتورة التي تخفضها، فتكون الإيرادات والهامش صافية من المرتجعات. البند الذي لم تغادر بضاعته المستودع يظهر "لم تُحتسب تكلفته بعد" ويُستبعد من الهامش.',
  'Each delivered line is costed at the moving average cost on the day it was delivered.':
    'تُحتسب تكلفة كل بند مسلّم بمتوسط التكلفة المتحرك في يوم تسليمه.',

  // glossary words these reports use
  'Moving average cost': 'متوسط التكلفة المتحرك',
  'The cost of one unit, worked out again after each purchase receipt: the value in stock divided by the quantity in stock.':
    'تكلفة الوحدة الواحدة، يُعاد حسابها بعد كل استلام شراء: قيمة المخزون مقسومة على كميته.',
  'Grouping amounts or stock by how old they are, for example invoices 31 to 60 days past due.':
    'تجميع المبالغ أو المخزون حسب عمرها، مثل الفواتير المتأخرة من 31 إلى 60 يوماً.',
  'Money customers owe you for invoices they have not paid yet.': 'المبالغ المستحقة لك على العملاء عن فواتير لم يدفعوها بعد.',
  'Ageing': 'الأعمار',
  'Back order': 'طلب متأخر التوريد',
  'Purchase order (PO)': 'أمر الشراء (PO)',
  'GRN': 'إشعار استلام البضاعة (GRN)',
  'How many units are physically in a warehouse.': 'عدد الوحدات الموجودة فعلياً في المستودع.',
  'A location that holds stock, such as a store room, shop or site store. A branch can have several.':
    'موقع يحتفظ بالمخزون، مثل غرفة تخزين أو متجر أو مخزن موقع. قد يكون للفرع أكثر من مستودع.',
  'Moving stock from one warehouse to another. It is dispatched first, then received.': 'نقل المخزون من مستودع إلى آخر. يُرسل أولاً ثم يُستلم.',
  'Stock that has left one warehouse but has not yet been received at the other.': 'مخزون غادر مستودعاً ولم يُستلم بعد في المستودع الآخر.',
  'The quantity at which you should order more. Below it, the item shows as low stock.': 'الكمية التي يجب عندها طلب المزيد. دونها يظهر الصنف منخفض المخزون.',
  'On hand minus what is already promised to customers on confirmed orders.': 'الموجود ناقص ما وُعد به العملاء في الطلبات المؤكدة.',
  'The part of a confirmed sales order line that the warehouse does not have yet. It waits on Back Orders until stock comes in, and arriving stock goes to it before anyone else can sell it.':
    'الجزء من بند أمر بيع مؤكد الذي لا يتوفر في المستودع بعد. ينتظر في الطلبات المتأخرة حتى يصل المخزون، ويُخصص له المخزون الوارد قبل أن يبيعه أي أحد آخر.',
  'Your order to a supplier, with items, quantities and prices.': 'طلبك إلى المورد، بالأصناف والكميات والأسعار.',
  'Goods Received Note: the record that goods from a purchase order arrived. It adds them to stock.':
    'إشعار استلام البضاعة: سجل وصول البضاعة من أمر الشراء. يضيفها إلى المخزون.',
  'Money customers owe you.': 'المبالغ المستحقة لك على العملاء.',
  'Grouping unpaid invoices by how late they are: current, 1 to 30 days, 31 to 60 days and so on.':
    'تجميع الفواتير غير المدفوعة حسب مدة تأخرها: الحالية، ومن 1 إلى 30 يوماً، ومن 31 إلى 60 يوماً وهكذا.',
  'The most a customer may owe you. An order above it is held until Finance releases it.': 'أقصى مبلغ يجوز أن يدين به العميل لك. الطلب الذي يتجاوزه يُوقف حتى تفرج عنه المالية.',
  'What the items you sold cost you to buy.': 'ما كلفتك شراء الأصناف التي بعتها.',
  'Sales minus cost of goods sold, often shown as a percentage of sales.': 'المبيعات ناقص تكلفة البضاعة المباعة، وغالباً تُعرض كنسبة من المبيعات.',
  'A document that reduces what a customer owes, for example after a return.': 'مستند يخفض ما يدين به العميل، مثلاً بعد مرتجع.',

  // column and figure notes
  'The moving average cost of one unit on the as-of date: what the stock in hand cost to buy, per unit.':
    'متوسط التكلفة المتحرك للوحدة في تاريخ التقرير: ما كلّف شراء المخزون الموجود، لكل وحدة.',
  'The reference of the accounting entry the movement was posted with.': 'مرجع القيد المحاسبي الذي رُحّلت به الحركة.',
  'Who the goods came from or went to: the supplier or customer, or the two warehouses of a transfer.':
    'من أين جاءت البضاعة أو إلى أين ذهبت: المورد أو العميل، أو مستودعا التحويل.',
  'Quantity that came into this warehouse with this movement.': 'الكمية التي دخلت هذا المستودع بهذه الحركة.',
  'Quantity that left this warehouse with this movement.': 'الكمية التي خرجت من هذا المستودع بهذه الحركة.',
  'The stock transfer number. Click it to open the transfer and receive the goods.': 'رقم تحويل المخزون. انقر عليه لفتح التحويل واستلام البضاعة.',
  'The warehouse the goods were sent from.': 'المستودع الذي أُرسلت منه البضاعة.',
  'The warehouse the goods are going to.': 'المستودع الذي تتجه إليه البضاعة.',
  'The date the goods left the sending warehouse.': 'تاريخ خروج البضاعة من المستودع المرسل.',
  'Quantity that left the sending warehouse on this transfer.': 'الكمية التي خرجت من المستودع المرسل في هذا التحويل.',
  'Quantity booked in at the receiving warehouse so far.': 'الكمية المسجلة في المستودع المستلم حتى الآن.',
  'Quantity still to arrive: sent or ordered, less what has been received.': 'الكمية التي لم تصل بعد: المرسلة أو المطلوبة ناقص ما استُلم.',
  'What the goods still on the road are worth, at moving average cost.': 'قيمة البضاعة التي لا تزال في الطريق، بمتوسط التكلفة المتحرك.',
  'Quantity held for confirmed sales orders that have not been delivered yet.': 'الكمية المحجوزة لأوامر بيع مؤكدة لم تُسلّم بعد.',
  'Quantity still to come into this warehouse on open purchase orders, with the order numbers.': 'الكمية المنتظر دخولها إلى هذا المستودع بأوامر شراء مفتوحة، مع أرقام الأوامر.',
  'How far available stock is below the reorder level.': 'مقدار نقص المخزون المتاح عن حد إعادة الطلب.',
  'Other warehouses that have this item free to transfer, with the quantity they can spare.': 'مستودعات أخرى لديها هذا الصنف متاحاً للتحويل، مع الكمية التي يمكنها الاستغناء عنها.',
  'Quantity that brings available stock to twice the reorder level, rounded up to a carton of 10.': 'الكمية التي ترفع المخزون المتاح إلى ضعف حد إعادة الطلب، مقربة إلى أعلى لكرتونة من 10.',
  'Quantity on the purchase order line.': 'الكمية في بند أمر الشراء.',
  'The value of the purchase order line at its unit cost, before VAT.': 'قيمة بند أمر الشراء بتكلفة الوحدة، قبل ضريبة القيمة المضافة.',
  'The value of the quantity still to arrive, at the purchase order unit cost, before VAT.': 'قيمة الكمية التي لم تصل بعد، بتكلفة الوحدة في أمر الشراء، قبل ضريبة القيمة المضافة.',
  "The day the invoice should be paid: the invoice date plus the customer's credit days.": 'اليوم الذي يجب أن تُدفع فيه الفاتورة: تاريخ الفاتورة مضافاً إليه أيام ائتمان العميل.',
  'The invoice amount including VAT.': 'مبلغ الفاتورة شاملاً ضريبة القيمة المضافة.',
  'How much of the invoice the customer has paid so far.': 'ما دفعه العميل من الفاتورة حتى الآن.',
  'Days since the due date on the as-of date. Zero or less means the invoice is not due yet.': 'الأيام منذ تاريخ الاستحقاق حتى تاريخ التقرير. صفر أو أقل يعني أن الفاتورة لم تستحق بعد.',
  'The age band of the invoice: Current, 1 to 30, 31 to 60, 61 to 90 or over 90 days past due.': 'الفئة العمرية للفاتورة: حالية، أو متأخرة من 1 إلى 30، أو من 31 إلى 60، أو من 61 إلى 90، أو أكثر من 90 يوماً.',
  'What the customer still owes on the invoice, including VAT.': 'ما لا يزال العميل مديناً به على الفاتورة، شاملاً ضريبة القيمة المضافة.',
  'How long this stock has been held, counted from the day it came in.': 'مدة بقاء هذا المخزون، محسوبة من يوم وروده.',
  'Days since the oldest stock still on hand at this location came in.': 'الأيام منذ ورود أقدم مخزون لا يزال موجوداً في هذا الموقع.',
  'Sales value of the line, before VAT. Credit notes show as minus amounts.': 'قيمة مبيعات البند قبل ضريبة القيمة المضافة. تظهر إشعارات الدائن كمبالغ سالبة.',
  'Cost of goods sold: what the items on the line cost you, at the cost the books used when they left the warehouse.':
    'تكلفة البضاعة المباعة: ما كلفتك أصناف البند، بالتكلفة التي سجلتها الدفاتر عند خروجها من المستودع.',
  'Revenue less cost of goods sold, in money.': 'الإيرادات ناقص تكلفة البضاعة المباعة، بالمبلغ.',
  'Gross margin as a share of revenue. Lines not costed yet are left out.': 'هامش الربح الإجمالي كنسبة من الإيرادات. تُستبعد البنود التي لم تُحتسب تكلفتها بعد.',
  'How many rows the table shows with the filters you applied.': 'عدد الصفوف التي يعرضها الجدول مع عوامل التصفية التي طبقتها.',
  'The balance of invoices past their due date.': 'رصيد الفواتير التي تجاوزت تاريخ استحقاقها.',

  // first-visit tip
  'First time on this report? Help explains what the chart does, what each column means and the keys that work here.':
    'أول مرة في هذا التقرير؟ تشرح المساعدة ما يفعله المخطط ومعنى كل عمود والمفاتيح التي تعمل هنا.',
  'Open help': 'فتح المساعدة',
  'Dismiss this tip': 'إخفاء هذه النصيحة',

  // empty page guidance
  'Try a wider date range, or clear the filters.': 'جرّب فترة أوسع، أو امسح عوامل التصفية.',
  'Try clearing the filters.': 'جرّب مسح عوامل التصفية.',
  'Try a wider date range.': 'جرّب فترة أوسع.',
  'Show the last 90 days': 'عرض آخر 90 يوماً',
  'Clear all filters': 'مسح كل عوامل التصفية',

  // ledger chart note
  '{name} ({value}) is left out of the bars so the other movements can be read.': 'تم استبعاد {name} ({value}) من الأعمدة حتى يمكن قراءة باقي الحركات.',
  'Hide it from the bars': 'إخفاؤه من الأعمدة',
  'Show it': 'إظهاره',

  // low stock row
  'Transfer {qty} {sku} to {wh}': 'تحويل {qty} من {sku} إلى {wh}',
  'Start a transfer to this warehouse': 'بدء تحويل إلى هذا المستودع',
  'Other locations hold this item, but all of it is reserved for orders': 'تحتفظ مواقع أخرى بهذا الصنف، لكنه محجوز بالكامل للطلبات',
  'No other location in your branches has stock. Another branch may have some: ask them or the Owner.': 'لا يوجد مخزون في أي موقع آخر ضمن فروعك. قد يكون لدى فرع آخر مخزون: اسألهم أو اسأل المالك.',
  'No other location has stock': 'لا يوجد مخزون في أي موقع آخر',

  // screen-reader labels and tooltips
  'Notifications, {n} unread': 'الإشعارات، {n} غير مقروءة',
  'Global search': 'البحث العام',
  'Search everything': 'البحث في كل شيء',
  'Share this report': 'مشاركة هذا التقرير',
  'Table density': 'كثافة الجدول',
  'Row actions': 'إجراءات الصف',
  'Open the item profile': 'فتح ملف الصنف',
  'Open the customer profile': 'فتح ملف العميل',
  'Open the supplier profile': 'فتح ملف المورد',
  // column heading tooltips on the reports
  'Running balance at this SKU and warehouse': 'الرصيد الجاري لهذا الصنف في هذا المستودع',
  'Days since dispatch': 'الأيام منذ الإرسال',
  'Still to come into this warehouse on open purchase orders': 'ما لم يدخل هذا المستودع بعد من أوامر الشراء المفتوحة',
  'Brings available stock to 2× reorder level': 'يرفع المخزون المتاح إلى ضعف حد إعادة الطلب',
  // notes on report headings that come from the field help (round 12: shown in Arabic too)
  "The item's own code (stock keeping unit). Unique for each item; used to search, scan and import.": 'رمز الصنف الخاص به (وحدة حفظ المخزون). فريد لكل صنف؛ يُستخدم للبحث والمسح والاستيراد.',
  'The product or service on this line. Its unit, price and VAT are filled in from the item record.': 'المنتج أو الخدمة في هذا البند. تُعبأ وحدته وسعره وضريبته من سجل الصنف.',
  'The number printed under the bars on the product or box. Type it or scan it. Scanning it on a document picks this item. If the same unit also comes with another barcode, click + Another barcode under the box.': 'الرقم المطبوع تحت الخطوط على المنتج أو العلبة. اكتبه أو امسحه. مسحه في مستند يختار هذا الصنف. إذا كانت الوحدة نفسها تأتي بباركود آخر أيضاً، فانقر على + باركود آخر تحت الخانة.',
  'The group this item, asset or record belongs to. Used to find it, to report on it and to set defaults.': 'المجموعة التي ينتمي إليها هذا الصنف أو الأصل أو السجل. تُستخدم للعثور عليه وإعداد التقارير عنه وضبط القيم الافتراضية.',
  'The brand or maker of the item. Used to search items and to report sales and stock by brand.': 'العلامة التجارية أو الشركة المصنعة للصنف. تُستخدم للبحث عن الأصناف وعرض المبيعات والمخزون حسب العلامة.',
  'The stock group the item belongs to.': 'مجموعة المخزون التي ينتمي إليها الصنف.',
  "The branch this is recorded under. Its income and costs show in that branch's reports, and only users of the branch see it.": 'الفرع المسجل تحته هذا السجل. تظهر إيراداته وتكاليفه في تقارير ذلك الفرع، ولا يراه إلا مستخدمو الفرع.',
  'The warehouse the stock is in or goes to.': 'المستودع الذي يوجد فيه المخزون أو يتجه إليه.',
  'The unit of measure, as printed on documents, such as PCS, CTN or KG.': 'وحدة القياس كما تُطبع على المستندات، مثل PCS أو CTN أو KG.',
  'The quantity physically in the warehouse now.': 'الكمية الموجودة فعلياً في المستودع الآن.',
  'The quantity shown in packs, such as cartons, as well as in the stock unit.': 'الكمية معروضة بالعبوات، مثل الكراتين، إضافة إلى وحدة المخزون.',
  'When free stock falls to this level, the item shows on the low stock list and a purchase is suggested.': 'عندما ينخفض المخزون الحر إلى هذا المستوى، يظهر الصنف في قائمة المخزون المنخفض ويُقترح الشراء.',
  'The value, in money.': 'القيمة بالمال.',
  'The date of the document. It decides which period and VAT return the amounts fall in.': 'تاريخ المستند. يحدد الفترة وإقرار الضريبة الذي تقع فيه المبالغ.',
  'The document this line or file belongs to.': 'المستند الذي ينتمي إليه هذا البند أو الملف.',
  'The kind of stock movement, such as receipt, delivery or transfer.': 'نوع حركة المخزون، مثل الاستلام أو التسليم أو التحويل.',
  'What is still outstanding: for a customer what they owe, for a supplier what you owe, for a leave type the days left.': 'ما لا يزال مستحقاً: للعميل ما يدين به، وللمورد ما تدين به أنت، ولنوع الإجازة الأيام المتبقية.',
  'The cost of one unit.': 'تكلفة الوحدة الواحدة.',
  'The cost of one unit. On a purchase it starts at the last price you paid this supplier; you can change it.': 'تكلفة الوحدة الواحدة. في الشراء تبدأ بآخر سعر دفعته لهذا المورد، ويمكنك تغييرها.',
  'Where the record stands now, such as Draft, Open or Closed. It decides which actions are offered next.': 'وضع السجل الآن، مثل مسودة أو مفتوح أو مغلق. يحدد الإجراءات المتاحة بعد ذلك.',
  'The number of days.': 'عدد الأيام.',
  'Stock you can still sell or move: on hand less what is already promised to orders.': 'المخزون الذي لا يزال بإمكانك بيعه أو نقله: الموجود ناقص ما وُعد به للطلبات.',
  'The purchase order this belongs to.': 'أمر الشراء الذي ينتمي إليه.',
  'The quantity ordered.': 'الكمية المطلوبة.',
  'The quantity or date you expect.': 'الكمية أو التاريخ المتوقع.',
  'The supplier this document is with. Their payment terms and address are filled in from their record.': 'المورد الخاص بهذا المستند. تُعبأ شروط الدفع والعنوان من سجله.',
  'The sales invoice this line, payment or return belongs to.': 'فاتورة المبيعات التي ينتمي إليها هذا البند أو الدفعة أو المرتجع.',
  'The date on the invoice. VAT falls in the period of this date and the due date counts from it.': 'التاريخ المدون على الفاتورة. تقع الضريبة في فترة هذا التاريخ ويُحسب تاريخ الاستحقاق منه.',
  'The customer this document is for. Their price list, credit terms and address are filled in from their record.': 'العميل الخاص بهذا المستند. تُعبأ قائمة الأسعار وشروط الائتمان والعنوان من سجله.',
  'How many, in the unit shown beside it.': 'العدد، بالوحدة المعروضة بجانبه.',
  'How much of this line has already been delivered to the customer.': 'ما سُلّم بالفعل للعميل من هذا البند.',
  'The sales order this line comes from. Click its number to open the order.': 'أمر البيع الذي جاء منه هذا البند. انقر على رقمه لفتح الأمر.',
  'The quantity, in the unit shown.': 'الكمية، بالوحدة المعروضة.',
  'The price of one unit, before VAT.': 'سعر الوحدة الواحدة، قبل ضريبة القيمة المضافة.',
  'The price of one unit, before VAT. It starts at the last price this customer or supplier had for the item; you can change it.': 'سعر الوحدة الواحدة، قبل ضريبة القيمة المضافة. يبدأ بآخر سعر لهذا العميل أو المورد للصنف، ويمكنك تغييره.',
}
