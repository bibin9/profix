/** Arabic for the public pages under /site (step 6, PR 1 of 4). English is the key, as in the app's other *_AR maps.
 *  The pages load only this map, not the app's full translation, so they stay small. tests/public-site.test.ts renders
 *  every page in Arabic and fails on any English word left over. */
export const SITE_AR: Record<string, string> = {
  // header, footer, titles
  'PROfix · ERP for UAE trading companies': 'PROfix · نظام تخطيط الموارد لشركات التجارة في الإمارات',
  'UAE compliance · PROfix': 'الامتثال في الإمارات · PROfix',
  'Moving from Tally · PROfix': 'الانتقال من Tally · PROfix',
  'Pricing · PROfix': 'الأسعار · PROfix',
  'Questions · PROfix': 'الأسئلة · PROfix',
  'Page not found · PROfix': 'الصفحة غير موجودة · PROfix',
  'PROfix home': 'الصفحة الرئيسية لـ PROfix',
  Menu: 'القائمة',
  'Close menu': 'إغلاق القائمة',
  Pages: 'الصفحات',
  'All pages': 'كل الصفحات',
  Home: 'الرئيسية',
  'UAE compliance': 'الامتثال في الإمارات',
  'Moving from Tally': 'الانتقال من Tally',
  Pricing: 'الأسعار',
  Questions: 'الأسئلة',
  'Sign in': 'تسجيل الدخول',
  'Skip to the content': 'انتقل إلى المحتوى',
  'Company legal name': 'الاسم القانوني للشركة',
  'Support hours': 'ساعات الدعم',
  'To be confirmed': 'قيد التأكيد',
  'Contact details': 'بيانات التواصل',
  'Book a demo': 'احجز عرضاً توضيحياً',
  'Ask for a quote': 'اطلب عرض سعر',
  'Start a free trial': 'ابدأ تجربة مجانية',

  // home
  'Stock, sales and VAT for UAE trading companies, in one place': 'المخزون والمبيعات وضريبة القيمة المضافة لشركات التجارة في الإمارات، في مكان واحد',
  'PROfix runs the trading day: quotations, deliveries, invoices and payments, with stock across every branch and warehouse, in English and Arabic.':
    'يدير PROfix يوم العمل التجاري: عروض الأسعار والتسليم والفواتير والمدفوعات، مع المخزون في كل فرع ومستودع، بالعربية والإنجليزية.',
  'The trading day, start to finish': 'يوم العمل التجاري من البداية إلى النهاية',
  Quotation: 'عرض السعر',
  'Price what the customer asked for and send it by email or WhatsApp. When they accept, it becomes a sales order.':
    'سعّر ما طلبه العميل وأرسله بالبريد الإلكتروني أو واتساب. وعندما يوافق يصبح أمر بيع.',
  Delivery: 'التسليم',
  'Deliver from the warehouse that holds the stock, with a delivery note for the goods.': 'سلّم من المستودع الذي يوجد فيه المخزون، مع إشعار تسليم للبضاعة.',
  Invoice: 'الفاتورة',
  'Raise the tax invoice with VAT for what was delivered.': 'أصدر الفاتورة الضريبية مع ضريبة القيمة المضافة لما تم تسليمه.',
  Payment: 'الدفع',
  'Record what the customer pays against their invoices. What is still owed shows by age.': 'سجّل ما يدفعه العميل مقابل فواتيره. ويظهر ما بقي مستحقاً حسب عمره.',
  'What PROfix does': 'ما يقدمه PROfix',
  'Stock across branches': 'المخزون في كل الفروع',
  "See each item's stock in every branch and warehouse. Move stock between them with a transfer that is dispatched, shows as in transit, and is then received.":
    'اطّلع على مخزون كل صنف في كل فرع ومستودع. وانقل المخزون بينها بتحويل يُرسل، ويظهر قيد النقل، ثم يُستلم.',
  'On the buying side: purchase orders, goods received and supplier bills.': 'وفي جانب الشراء: أوامر الشراء واستلام البضائع وفواتير الموردين.',
  'Your team, each in their place': 'فريقك، كلٌّ في مكانه',
  'Each user has a role and the branches they work in, and sees only the screens their role allows.': 'لكل مستخدم دور وفروع يعمل فيها، ولا يرى إلا الشاشات التي يسمح بها دوره.',
  'Made for the UAE': 'مصمم للإمارات',
  'VAT 201 returns, e-invoicing readiness and corporate tax workings.': 'إقرارات ضريبة القيمة المضافة VAT 201، والجاهزية للفوترة الإلكترونية، وحسابات ضريبة الشركات.',
  'Coming from Tally? Your masters and past sales can come with you.': 'قادم من Tally؟ يمكن أن تنتقل معك بياناتك الأساسية ومبيعاتك السابقة.',
  'On your phone': 'على هاتفك',
  "PROfix works in the phone's browser and can be added to the home screen, where it opens full screen like an app.":
    'يعمل PROfix في متصفح الهاتف ويمكن إضافته إلى الشاشة الرئيسية، فيفتح بملء الشاشة مثل التطبيق.',

  // compliance
  'The UAE tax rules a trading company works with, the dates that apply, and what PROfix does for each. Every date links to the official page it comes from.':
    'قواعد الضرائب في الإمارات التي تتعامل معها شركة التجارة، والتواريخ المطبقة، وما يقدمه PROfix لكل منها. كل تاريخ مرتبط بالصفحة الرسمية التي أُخذ منها.',
  'This page is a summary, not tax advice. Check the official page before you act.': 'هذه الصفحة ملخص وليست استشارة ضريبية. راجع الصفحة الرسمية قبل أن تتخذ أي إجراء.',
  'The rule': 'القاعدة',
  'In PROfix': 'في PROfix',
  'VAT returns': 'إقرارات ضريبة القيمة المضافة',
  'File the VAT return and pay the VAT within 28 days of the end of each tax period.': 'قدّم إقرار ضريبة القيمة المضافة وادفع الضريبة خلال 28 يوماً من نهاية كل فترة ضريبية.',
  'Fills the boxes of the VAT 201 return from posted invoices, credit notes and bills.': 'يملأ خانات إقرار VAT 201 من الفواتير والإشعارات الدائنة وفواتير الموردين المرحّلة.',
  'Splits sales by emirate from the selling branch, and puts reverse-charge purchases in boxes 3 and 10.': 'يوزّع المبيعات حسب الإمارة بحسب الفرع البائع، ويضع مشتريات الاحتساب العكسي في الخانتين 3 و10.',
  'Checks the return against the VAT accounts in the ledger before it can be marked as filed.': 'يطابق الإقرار مع حسابات ضريبة القيمة المضافة في دفتر الأستاذ قبل أن يمكن تسجيله كمقدَّم.',
  'Once you have filed with the FTA, marking the return as filed locks the period and moves the VAT to VAT due; you then record the payment from your bank.':
    'بعد أن تقدّم الإقرار إلى الهيئة الاتحادية للضرائب، يؤدي تسجيله كمقدَّم إلى إقفال الفترة ونقل الضريبة إلى الضريبة المستحقة، ثم تسجّل الدفع من حسابك البنكي.',
  'E-invoicing': 'الفوترة الإلكترونية',
  'Businesses with annual revenue of AED 50 million or more: e-invoicing in place by 1 January 2027.': 'الشركات التي تبلغ إيراداتها السنوية 50 مليون درهم أو أكثر: تطبيق الفوترة الإلكترونية بحلول 1 يناير 2027.',
  'Other businesses: appoint an Accredited Service Provider (ASP) by 31 March 2027 and go live on 1 July 2027.': 'الشركات الأخرى: تعيين مزود خدمة معتمد (ASP) بحلول 31 مارس 2027 وبدء التطبيق في 1 يوليو 2027.',
  'Keeps the ASP you appoint, your go-live date, the seller details every e-invoice needs and each customer’s Peppol status.':
    'يحفظ مزود الخدمة المعتمد الذي تعيّنه، وتاريخ بدء التطبيق، وبيانات البائع التي تحتاجها كل فاتورة إلكترونية، وحالة Peppol لكل عميل.',
  'Checks every invoice and credit note dated from your go-live date against the Ministry of Finance’s mandatory fields, and says how to fix anything missing.':
    'يفحص كل فاتورة وإشعار دائن مؤرخ من تاريخ بدء التطبيق مقابل الحقول الإلزامية لوزارة المالية، ويبيّن كيفية إصلاح أي نقص.',
  'Gives each invoice and credit note as a PINT AE XML file to download.': 'يتيح تنزيل كل فاتورة وإشعار دائن كملف PINT AE XML.',
  'Sending through an ASP is not switched on in PROfix yet.': 'الإرسال عبر مزود الخدمة المعتمد غير مفعّل في PROfix بعد.',
  'Corporate tax': 'ضريبة الشركات',
  '0% on taxable income up to AED 375,000, and 9% on taxable income above it.': '0% على الدخل الخاضع للضريبة حتى 375,000 درهم، و9% على ما يزيد عن ذلك.',
  'File the corporate tax return and pay the tax within nine months of the end of the tax period.': 'قدّم إقرار ضريبة الشركات وادفع الضريبة خلال تسعة أشهر من نهاية الفترة الضريبية.',
  'Works out the year’s estimate from the ledger.': 'يحسب تقدير السنة من دفتر الأستاذ.',
  'Takes your adjustments: half of entertainment added back, fines, exempt income, and losses brought forward (used up to 75% of the taxable income).':
    'يأخذ تعديلاتك: إضافة نصف مصروفات الضيافة، والغرامات، والدخل المعفى، والخسائر المرحّلة (تُستخدم حتى 75% من الدخل الخاضع للضريبة).',
  'Books the provision to the ledger and shows the date the return is due.': 'يقيّد المخصص في دفتر الأستاذ ويبيّن تاريخ استحقاق الإقرار.',
  'Cash payments and input VAT': 'المدفوعات النقدية وضريبة المدخلات',
  'For supplies dated on or after 1 January 2027, input VAT on supplies paid in cash cannot be recovered above these limits: AED 100,000 for one supply, and AED 1,000,000 for all cash-paid supplies in any 12 consecutive months.':
    'للتوريدات المؤرخة في 1 يناير 2027 أو بعده، لا يمكن استرداد ضريبة المدخلات على التوريدات المدفوعة نقداً فوق هذين الحدين: 100,000 درهم للتوريد الواحد، و1,000,000 درهم لكل التوريدات المدفوعة نقداً خلال أي 12 شهراً متتالية.',
  'Splitting a supply, its invoices or its payments to stay under the limits is not allowed.': 'لا يجوز تجزئة التوريد أو فواتيره أو دفعاته للبقاء تحت الحدين.',
  'Every supplier payment records the bank or cash account it was paid from, so cash payments show in that cash account’s ledger.':
    'تسجّل كل دفعة لمورد الحساب البنكي أو النقدي الذي دُفعت منه، فتظهر المدفوعات النقدية في دفتر ذلك الحساب النقدي.',
  'PROfix does not yet warn when cash payments pass these limits.': 'لا ينبّه PROfix بعد عندما تتجاوز المدفوعات النقدية هذين الحدين.',
  'Federal Tax Authority: Filing VAT returns and making payments': 'الهيئة الاتحادية للضرائب: تقديم إقرارات ضريبة القيمة المضافة والدفع',
  'Ministry of Finance, 29 September 2025: the e-invoicing decisions and timelines': 'وزارة المالية، 29 سبتمبر 2025: قرارات الفوترة الإلكترونية وجداولها الزمنية',
  'Ministry of Finance, 10 May 2026: amendments to the e-invoicing decisions': 'وزارة المالية، 10 مايو 2026: تعديلات قرارات الفوترة الإلكترونية',
  'Ministry of Finance, 1 February 2023: the corporate tax threshold': 'وزارة المالية، 1 فبراير 2023: حد الدخل الخاضع لضريبة الشركات',
  'Federal Tax Authority, 3 August 2026: corporate tax returns within the legal deadline': 'الهيئة الاتحادية للضرائب، 3 أغسطس 2026: تقديم إقرارات ضريبة الشركات في الموعد القانوني',
  'Ministerial Decision No. 256 of 2026 (Ministry of Finance)': 'القرار الوزاري رقم 256 لسنة 2026 (وزارة المالية)',
  'Ministry of Finance, 9 December 2026: the cash payment threshold for input tax': 'وزارة المالية، 9 ديسمبر 2026: حد المدفوعات النقدية لاسترداد ضريبة المدخلات',

  // Tally
  'PROfix reads the XML export of TallyPrime and Tally.ERP 9, so your Tally company comes across as it is, and you see everything before it is saved.':
    'يقرأ PROfix ملف XML المُصدَّر من TallyPrime وTally.ERP 9، فتنتقل شركتك من Tally كما هي، وترى كل شيء قبل حفظه.',
  'What comes across from the masters export': 'ما ينتقل من ملف البيانات الأساسية',
  'Ledgers, under their groups, as accounts in the chart of accounts, with their opening balances.': 'الحسابات تحت مجموعاتها، كحسابات في دليل الحسابات، مع أرصدتها الافتتاحية.',
  'Sundry Debtors as customers, with their open bills, phone, email, address, TRN, credit days and credit limit.':
    'المدينون (Sundry Debtors) كعملاء، مع فواتيرهم المفتوحة والهاتف والبريد الإلكتروني والعنوان ورقم التسجيل الضريبي وأيام الائتمان وحد الائتمان.',
  'Sundry Creditors as suppliers, with their open bills, phone, email, address, TRN and credit days.':
    'الدائنون (Sundry Creditors) كموردين، مع فواتيرهم المفتوحة والهاتف والبريد الإلكتروني والعنوان ورقم التسجيل الضريبي وأيام الائتمان.',
  'Stock items, with their unit, group, category, HS code, standard cost and price. The Tally alias or part number is kept as the old code.':
    'أصناف المخزون، مع الوحدة والمجموعة والفئة ورمز النظام المنسق والتكلفة والسعر المعياريين. ويُحفظ الاسم البديل أو رقم القطعة في Tally كرمز قديم.',
  'Opening stock by godown and batch, with expiry dates. You choose the warehouse each godown goes to.': 'المخزون الافتتاحي حسب المخزن والدفعة، مع تواريخ الصلاحية. وتختار أنت المستودع الذي يذهب إليه كل مخزن.',
  'Units, matched to PROfix units (Nos becomes PCS, for example).': 'الوحدات، مطابقة لوحدات PROfix (مثلاً Nos تصبح PCS).',
  'Past sales': 'المبيعات السابقة',
  'A Day Book export brings in past sales invoices as read-only history, matched to your customers and items, so each customer’s last rates show from the first day. Nothing is posted from them: no invoice, stock or balance changes.':
    'ملف Day Book المُصدَّر يُدخل فواتير المبيعات السابقة كسجل للاطلاع فقط، مطابقة لعملائك وأصنافك، فتظهر آخر أسعار كل عميل من اليوم الأول. ولا يُرحّل منها شيء: لا تتغير أي فاتورة أو مخزون أو رصيد.',
  'What stays in Tally': 'ما يبقى في Tally',
  'Your past vouchers. PROfix starts from opening balances on your go-live date, and keeps the past sales only as history for rates.':
    'قيودك السابقة. يبدأ PROfix من الأرصدة الافتتاحية في تاريخ بدء العمل، ويحتفظ بالمبيعات السابقة كسجل للأسعار فقط.',
  'How it works': 'كيف يعمل',
  'In TallyPrime press Alt+E (Export), choose Masters, set the type to All Masters and the format to XML. In Tally.ERP 9 use Display, List of Accounts, then Alt+E.':
    'في TallyPrime اضغط Alt+E (تصدير)، واختر Masters، واضبط النوع على All Masters والصيغة على XML. وفي Tally.ERP 9 استخدم Display ثم List of Accounts ثم Alt+E.',
  'PROfix reads the file and shows a preview: what will be created, what is already there, and anything to fix. Nothing is saved at this step.':
    'يقرأ PROfix الملف ويعرض معاينة: ما سيُنشأ، وما هو موجود من قبل، وما يحتاج إلى إصلاح. ولا يُحفظ شيء في هذه الخطوة.',
  'On import, opening balances and stock are dated on your go-live date and posted in one go: if any part fails, nothing is kept. The same file cannot be imported twice.':
    'عند الاستيراد، تُؤرَّخ الأرصدة الافتتاحية والمخزون بتاريخ بدء العمل وتُرحّل دفعة واحدة: إذا فشل أي جزء لا يُحفظ شيء. ولا يمكن استيراد الملف نفسه مرتين.',
  'Compare the trial balance in PROfix with Tally’s opening trial balance. If they differ, the difference is shown and stays in Opening Balance Equity until it is corrected.':
    'قارن ميزان المراجعة في PROfix بميزان المراجعة الافتتاحي في Tally. وإذا اختلفا يظهر الفرق ويبقى في حقوق ملكية الأرصدة الافتتاحية حتى يُصحح.',
  'From Excel or CSV too': 'ومن Excel أو CSV أيضاً',
  'Items, opening stock, customers, suppliers, ledger accounts and opening balances can also come from Excel or CSV, using PROfix’s templates. Every row is checked first, and you see what will be added, what will be updated and what needs fixing.':
    'يمكن أيضاً إدخال الأصناف والمخزون الافتتاحي والعملاء والموردين والحسابات والأرصدة الافتتاحية من Excel أو CSV باستخدام قوالب PROfix. ويُفحص كل صف أولاً، فترى ما سيُضاف وما سيُحدَّث وما يحتاج إلى إصلاح.',
  'Keys you already know': 'مفاتيح تعرفها من قبل',
  'Sales invoice': 'فاتورة مبيعات',
  'Payment (pay a supplier)': 'سند صرف (الدفع لمورد)',
  'Receipt (customer payment)': 'سند قبض (دفعة من عميل)',
  Journal: 'قيد يومية',
  'Purchase bill': 'فاتورة مشتريات',
  'Save the open form': 'حفظ النموذج المفتوح',
  'Close the open form': 'إغلاق النموذج المفتوح',
  'How long it takes': 'كم يستغرق ذلك',
  'That depends on the size and state of your Tally data. Book a demo and we will look at it with you.': 'يعتمد ذلك على حجم بياناتك في Tally وحالتها. احجز عرضاً توضيحياً وسننظر فيها معك.',

  // pricing
  'Prices to be confirmed.': 'الأسعار قيد التأكيد.',
  'The figures below are placeholders, not offers.': 'الأرقام أدناه مؤقتة وليست عروضاً.',
  'Loading prices…': 'جارٍ تحميل الأسعار…',
  'The prices could not be loaded. Please try again later.': 'تعذر تحميل الأسعار. يرجى المحاولة لاحقاً.',
  Billing: 'الفوترة',
  Monthly: 'شهرياً',
  Yearly: 'سنوياً',
  'a month': 'في الشهر',
  'a year': 'في السنة',
  'less than paying monthly by': 'أقل من الدفع الشهري بنسبة',
  'Quote only': 'بعرض سعر فقط',
  'Price to be confirmed': 'السعر قيد التأكيد',
  Includes: 'تشمل',
  'Prices are in UAE dirhams.': 'الأسعار بالدرهم الإماراتي.',

  // questions
  'Where is my data kept?': 'أين تُحفظ بياناتي؟',
  'Is PROfix in Arabic?': 'هل PROfix متوفر بالعربية؟',
  'Yes. The screens switch between English and Arabic at any time, and in Arabic they read right to left.': 'نعم. تتبدل الشاشات بين العربية والإنجليزية في أي وقت، وبالعربية تُقرأ من اليمين إلى اليسار.',
  'Does it work on phones?': 'هل يعمل على الهواتف؟',
  'Yes. PROfix works in the browser on iPhone and Android phones and tablets, and can be added to the home screen, where it opens full screen like an app. It needs an internet connection: every figure and every save goes to the server.':
    'نعم. يعمل PROfix في المتصفح على هواتف وأجهزة iPhone وAndroid اللوحية، ويمكن إضافته إلى الشاشة الرئيسية فيفتح بملء الشاشة مثل التطبيق. ويحتاج إلى اتصال بالإنترنت: كل رقم وكل حفظ يذهب إلى الخادم.',
  'What support do I get?': 'ما الدعم الذي أحصل عليه؟',
  'How do I cancel?': 'كيف ألغي الاشتراك؟',
  'What happens to my data after a trial?': 'ماذا يحدث لبياناتي بعد الفترة التجريبية؟',
  'Can I bring my data from Tally?': 'هل يمكنني نقل بياناتي من Tally؟',
  'Yes, from Tally’s XML export.': 'نعم، من ملف XML المُصدَّر من Tally.',

  // page not found
  'Page not found': 'الصفحة غير موجودة',
  'Go to the PROfix home page': 'اذهب إلى الصفحة الرئيسية لـ PROfix',
}
