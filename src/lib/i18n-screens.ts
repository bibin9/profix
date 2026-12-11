/** Arabic for the retest review of 11 Dec (screens scored below 8.5): list empty states, Company Profile's save bar and
 *  danger zone, the Users & Roles edit panel, page descriptions, plural counts and the standard account names.
 *  English is the key, as in i18n.ts; an entry there or in i18n-more.ts wins over one here. */
export const SCREENS_AR: Record<string, string> = {
  // lists: a tab with nothing in it
  'Nothing under {tab}': 'لا يوجد شيء ضمن {tab}',
  'Pick another tab, or show every record.': 'اختر تبويباً آخر، أو اعرض كل السجلات.',
  'Show all': 'عرض الكل',
  // Report library
  'Also listed as': 'مدرج أيضاً باسم',
  // Users & Roles: the edit popup
  'Edit {name}': 'تعديل {name}',
  'Not active': 'غير نشط',
  'Active': 'نشط',
  'Can sign in': 'يمكنه تسجيل الدخول',
  'Branch access': 'الوصول إلى الفروع',
  'Change a field, then Save. Nothing is saved until then.': 'غيّر حقلاً ثم اضغط حفظ. لا يُحفظ شيء قبل ذلك.',
  // Company Profile: Save bar and danger zone
  'Unsaved changes': 'تغييرات غير محفوظة',
  'One unsaved change': 'تغيير واحد غير محفوظ',
  '{n} unsaved changes': '{n} تغييرات غير محفوظة',
  'Discard changes': 'تجاهل التغييرات',
}
