/* UAT 31 Dec (Arabic): the smart alerts are worked out and worded on the server, in English. On an Arabic screen each known phrase is
 * said in Arabic here and its names, codes, amounts and dates stay as they are. A phrase not on the list stays in English. */
import { getLang, iso, t } from './i18n'
import { monthName } from './util'

const N = '(-?[\\d,]+)', A = '(-?[A-Z]{3} -?[\\d,.]+|-?[\\d,.]+)'
/** [the server's English, the Arabic]; $1, $2… are its values, in the order they come in the English. */
const PHRASES: [RegExp, string][] = ([
  // titles
  [`${N} customer invoices? overdue`, 'فواتير عملاء متأخرة: $1'],
  [`${N} late payers?$`, 'عملاء متأخرون في السداد: $1'],
  [`${N} supplier bills? overdue, ${N} due in ${N} days`, 'فواتير موردين متأخرة: $1، ومستحقة خلال $3 يوماً: $2'],
  [`${N} supplier bills? due in ${N} days`, 'فواتير موردين مستحقة خلال $2 يوماً: $1'],
  [`${N} items? short or below reorder level`, 'أصناف ناقصة أو دون حد إعادة الطلب: $1'],
  [`${N} items? not sold in ${N} days`, 'أصناف لم تُبع منذ $2 يوماً: $1'],
  [`${N} expense accounts? well above normal this month`, 'حسابات مصروفات أعلى بكثير من المعتاد هذا الشهر: $1'],
  [`${N} invoices? below ([\\d.]+)% margin`, 'فواتير بهامش أقل من $2%: $1'],
  [`Cash may run short in the next ${N} days`, 'قد لا يكفي النقد خلال الأيام القادمة ($1 يوماً)'],
  [`More cash went out than came in over the last ${N} days`, 'النقد الخارج أكثر من الداخل خلال آخر $1 يوماً'],
  [`${N} customer prices? ending within ${N} days`, 'أسعار عملاء تنتهي خلال $2 يوماً: $1'],
  [`${N} drafts? not submitted for over ${N} days`, 'مسودات لم تُقدَّم منذ أكثر من $2 يوماً: $1'],
  [`${N} records? with no expiry date`, 'سجلات بلا تاريخ انتهاء: $1'],
  ...([['trade licences?', 'رخص تجارية'], ['staff documents?', 'مستندات موظفين'], ['stock batch(?:es)?', 'دفعات مخزون'], ['quotations?', 'عروض أسعار'], ['letters? of credit', 'اعتمادات مستندية']] as const).flatMap(([en, ar]): [string, string][] => [
    [`${N} ${en}: ${N} expired, ${N} expiring within ${N} days`, `${ar}: $1، منها منتهية: $2، وتنتهي خلال $4 يوماً: $3`],
    [`${N} ${en} expiring within ${N} days`, `${ar} تنتهي خلال $2 يوماً: $1`], [`${N} ${en} expired`, `${ar} منتهية: $1`]]),
  // what to do
  [`${A} past the due date; the oldest is ${N} days? late\\.`, '$1 تجاوزت تاريخ الاستحقاق، وأقدمها متأخرة $2 يوماً.'],
  [`Customers with an invoice over ${N} days late or ${N} or more overdue invoices: ${A} owed\\. Chase them before giving more credit\\.`, 'عملاء لديهم فاتورة متأخرة أكثر من $1 يوماً أو $2 فواتير متأخرة أو أكثر: المستحق $3. تابعهم قبل منح ائتمان إضافي.'],
  [`${A} to pay by ([^,.]+), of which ${A} is already past due\\.`, '$1 للدفع حتى $2، منها $3 متأخرة بالفعل.'],
  [`${A} to pay by ([^,.]+)\\.`, '$1 للدفع حتى $2.'],
  [`${N} cannot cover what is held for orders\\.`, 'أصناف لا تغطي المحجوز للطلبات: $1.'],
  ['Order or transfer before they run out\\.', 'اطلبها أو انقلها قبل أن تنفد.'],
  [`${A} of stock at cost is lying unsold\\.`, 'مخزون راكد بالتكلفة: $1.'], ['Stock is lying unsold\\.', 'يوجد مخزون راكد.'],
  ['Consider a promotion, a transfer to a busier branch or returning it to the supplier\\.', 'فكّر في عرض ترويجي أو نقله إلى فرع أنشط أو إرجاعه إلى المورد.'],
  ['Spent so far this month is more than ([\\d.]+)% above the monthly average of the last three months\\. Check for a duplicate bill or an entry in the wrong account\\.', 'المصروف هذا الشهر حتى الآن أعلى بأكثر من $1% من متوسط آخر ثلاثة أشهر. تحقق من فاتورة مكررة أو قيد في حساب خاطئ.'],
  [`In the last ${N} days, ${N} sold below cost\\.`, 'خلال آخر $1 يوماً، بيع منها بأقل من التكلفة: $2.'], [`In the last ${N} days\\.`, 'خلال آخر $1 يوماً.'],
  ['Check the price or the discount given\\.', 'راجع السعر أو الخصم الممنوح.'],
  [`Bank and cash today ${A}\\. Last ${N} days: in ${A}, out ${A} \\(net ${A}; the ${N} days before: net ${A}\\)\\.`, 'البنك والنقد اليوم $1. آخر $2 يوماً: داخل $3، خارج $4 (الصافي $5، والفترة السابقة لها ($6 يوماً): الصافي $7).'],
  [`Next ${N} days: customers owe ${A} falling due, bills to pay ${A}, leaving about ${A}\\.`, 'خلال $1 يوماً القادمة: مستحق على العملاء $2، وفواتير للدفع $3، والمتبقي حوالي $4.'],
  ['After the last day, quotations and invoices for (?:this customer|these customers) start from the price list again\\. Agree a new price with the customer, or let it end\\.', 'بعد اليوم الأخير تعود عروض الأسعار والفواتير إلى قائمة الأسعار. اتفق مع العميل على سعر جديد أو اتركه ينتهي.'],
  ['Nothing in these is posted to stock or the books\\. Submit each one, or delete it if it is no longer needed\\.', 'لم يُرحَّل شيء منها إلى المخزون أو الدفاتر. قدّم كل مسودة أو احذفها إن لم تعد لازمة.'],
  ['Ask each company for its renewed trade licence, then enter the new date on its record\\.', 'اطلب من كل شركة رخصتها التجارية المجددة، ثم أدخل التاريخ الجديد في سجلها.'],
  ['Visas, Emirates IDs and passports\\. Renew each one, then enter the new date in Visas & Documents\\.', 'التأشيرات والهويات الإماراتية وجوازات السفر. جدّد كل مستند ثم أدخل التاريخ الجديد في التأشيرات والمستندات.'],
  ['Sell the earliest first\\. An expired batch cannot be sold: write it off, or return it to the supplier\\.', 'بِع الأقرب انتهاءً أولاً. لا يمكن بيع دفعة منتهية: اشطبها أو أرجعها إلى المورد.'],
  ['Not ordered yet\\. Call the customer, or give a later expiry date\\.', 'لم يُطلب بعد. اتصل بالعميل أو حدّد تاريخ انتهاء لاحقاً.'],
  ['The supplier must present the shipping documents before the expiry, or the bank has to amend it\\.', 'على المورد تقديم مستندات الشحن قبل الانتهاء، وإلا وجب على البنك تعديله.'],
  ['No alert can come for these until the date is filled in\\.', 'لا يمكن أن يصل تنبيه عنها حتى يُدخل التاريخ.'],
  // the lines
  [`^Due (.+), ${N} days late$`, 'مستحقة في $1، متأخرة $2 يوماً'], [`${N} overdue invoices?, oldest ${N} days late`, 'فواتير متأخرة: $1، أقدمها متأخرة $2 يوماً'],
  ['Their invoice (.+?), ', 'فاتورتهم $1، '], [`${N} days overdue`, 'متأخرة $1 يوماً'], ['due today', 'مستحقة اليوم'], ['\\bdue (\\d[\\w /-]+)$', 'مستحقة في $1'],
  [`${N} (\\S+) available`, 'المتاح $1 $2'], [`\\(${N} held for orders\\)`, '(محجوز للطلبات: $1)'], [`, reorder level ${N}`, '، حد إعادة الطلب $1'], [`, ${N} on order`, '، تحت الطلب $1'],
  [`${N} (\\S+) on hand`, 'في المخزون $1 $2'], ['last sold ([\\d\\w -]+)', 'آخر بيع $1'], ['never sold', 'لم يُبع قط'],
  ['Nothing in the last three months', 'لا شيء في آخر ثلاثة أشهر'], [`Usually ${A} a month, ${N}% more so far`, 'المعتاد $1 شهرياً، أعلى بنسبة $2% حتى الآن'],
  [`margin (-?[\\d.]+)% on ${A} of goods`, 'هامش $1% على بضاعة بقيمة $2'],
  ['^Bank and cash today$', 'البنك والنقد اليوم'], ['Book balance of every bank and cash account', 'الرصيد الدفتري لكل حسابات البنك والنقد'],
  [`Net cash flow, last ${N} days`, 'صافي التدفق النقدي، آخر $1 يوماً'], [`Net cash flow, the ${N} days before`, 'صافي التدفق النقدي، الفترة السابقة ($1 يوماً)'], [`^In ${A}, out ${A}$`, 'داخل $1، خارج $2'],
  [`Customer invoices falling due in ${N} days`, 'فواتير عملاء تستحق خلال $1 يوماً'], ['Not yet overdue', 'لم تتأخر بعد'], ['Supplier bills to pay by (.+)', 'فواتير موردين للدفع حتى $1'], ['Including any already overdue', 'بما فيها المتأخرة'],
  ['last day today', 'آخر يوم اليوم'], [`ends (.+), in ${N} days?`, 'ينتهي في $1، خلال $2 يوماً'],
  [`${N} days old`, 'عمرها $1 يوماً'], [', saved by (.+)', '، حفظها $1'],
  [', licence ([^,]+)', '، رخصة $1'], ['expired today', 'انتهت اليوم'], [`expired ${N} days? ago`, 'انتهت منذ $1 يوماً'], ['[Ee]xpires today', 'تنتهي اليوم'], ['[Ee]xpires tomorrow', 'تنتهي غداً'], ['[Ee]xpired yesterday', 'انتهت أمس'], [`[Ee]xpires in ${N} days?`, 'تنتهي خلال $1 يوماً'], [`[Ee]xpired ${N} days? ago`, 'انتهت منذ $1 يوماً'],
  ['· batch (\\S+)', '· دفعة $1'], ['Employee, no date for: (.+)', 'موظف، بلا تاريخ: $1'], ['Stock batch, no expiry date', 'دفعة مخزون بلا تاريخ انتهاء'], ['Customer, no trade licence expiry', 'عميل بلا تاريخ انتهاء للرخصة التجارية'], ['Supplier, no trade licence expiry', 'مورد بلا تاريخ انتهاء للرخصة التجارية'],
  ['^Customer,', 'عميل،'], ['^Supplier,', 'مورد،'], ['^Customer،', 'عميل،'], ['^Supplier،', 'مورد،'],
  [`${N} employees?`, 'موظفون: $1'], [`${N} stock batch(?:es)?`, 'دفعات مخزون: $1'], [`${N} customers?`, 'عملاء: $1'], [`${N} suppliers?`, 'موردون: $1'],
  ['· (Visa|Emirates ID|Passport|Labour card)$', '· $1'],
] as [string, string][]).map(([re, ar]) => [new RegExp(re), ar])

/** A line's name is a customer, an item or an account, so only the wording around it is looked at. */
const NAMED = /^\^?(Bank and cash today|Net cash flow|Customer invoices falling|Supplier bills to pay|· )/
const LABELS = PHRASES.filter(([re]) => NAMED.test(re.source))

const EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], DATE = new RegExp(`(\\d{1,2}) (${EN.join('|')}) (\\d{4})`, 'g')

/** One of the server's alert sentences, in the screen's language. */
export function alertText(s: string, name = false): string {
  if (getLang() !== 'ar' || !s) return s
  const whole = t(s)
  if (whole !== s) return whole
  return (name ? LABELS : PHRASES).reduce((out, [re, ar]) => out.replace(re, (...m: unknown[]) => ar.replace(/\$(\d)/g, (_, k: string) => iso(t(String(m[Number(k)] ?? ''))))), s).replace(DATE, (_, d: string, m: string, y: string) => `${d} ${monthName(EN.indexOf(m))} ${y}`)
}
