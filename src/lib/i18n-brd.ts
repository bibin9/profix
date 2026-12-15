/** Arabic for the BRD v1.2 screens that arrived without it (item categories, procurement reports). */
export const BRD_AR: Record<string, string> = {
  'Items are filed in a tree of categories, as deep as you need (Stationery › Pen › Ball Pen), and each category can ask for its own attributes. The first two levels are also the stock category and stock group that reports, price lists and stock screens filter and total by.':
    'تُصنَّف الأصناف في شجرة فئات بالعمق الذي تحتاجه (قرطاسية › أقلام › أقلام حبر جاف)، ويمكن لكل فئة أن تطلب سماتها الخاصة. المستويان الأولان هما أيضاً فئة المخزون ومجموعة المخزون اللتان تُصفّى وتُجمَع بهما التقارير وقوائم الأسعار وشاشات المخزون.',
  'What the company owes each supplier on a date, by how long past the due date. Click a supplier to see the bills behind the figure; click a bill to open it.':
    'ما تدين به الشركة لكل مورد في تاريخ معيّن، حسب مدة التأخر عن تاريخ الاستحقاق. انقر على مورد لعرض الفواتير وراء المبلغ، وانقر على فاتورة لفتحها.',
  'Supplier bills to pay: due today and overdue on a date, grouped by supplier with subtotals, ready to print, save as PDF or export.':
    'فواتير الموردين المطلوب سدادها: المستحقة اليوم والمتأخرة في تاريخ معيّن، مجمّعة حسب المورد مع مجاميع فرعية، جاهزة للطباعة أو الحفظ PDF أو التصدير.',
  'Every supplier bill in the period with its order and goods receipt, gross, discounts, net, VAT and total; purchase returns are shown negative. Click a row to open the document.':
    'كل فاتورة مورد في الفترة مع أمر الشراء وإيصال الاستلام، والإجمالي والخصومات والصافي وضريبة القيمة المضافة والمجموع؛ تظهر مرتجعات الشراء بالسالب. انقر على صف لفتح المستند.',
  "Every goods receipt in the period with the supplier's delivery note, the orders it received, where the goods went, and how much is billed. Goods received and not billed are shown apart from payables.":
    'كل إيصال استلام بضاعة في الفترة مع إشعار تسليم المورد، والأوامر التي استلمها، ومكان البضاعة، والمبلغ المفوتر. تظهر البضاعة المستلمة غير المفوترة منفصلة عن الذمم الدائنة.',
  'Payables Ageing': 'أعمار الذمم الدائنة',
  'Payables Due': 'الذمم الدائنة المستحقة',
  'Purchase Register': 'سجل المشتريات',
  'Goods Receipt Register': 'سجل إيصالات الاستلام',
  // BRD v1.3, stream E: the tax code on order and bill lines
  'Tax code': 'رمز الضريبة',
  'VAT': 'ضريبة القيمة المضافة',
  'Standard rated': 'خاضع للنسبة الأساسية',
  'Zero rated': 'خاضع لنسبة الصفر',
  'Exempt': 'معفى',
  'Reverse charge': 'احتساب عكسي',
  'Out of scope': 'خارج نطاق الضريبة',
  'An overseas supplier is always reverse charge.': 'المورد من خارج الدولة يخضع دائماً للاحتساب العكسي.',
}
