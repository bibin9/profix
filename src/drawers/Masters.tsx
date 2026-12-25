import { SuggestionPanel } from '../components/Suggestions'
import { CustomerSummary } from '../components/CrmWriting'
import { ContactEdit } from '../components/ContactFields'
import { ConversationPanel } from '../components/Conversation'
import { CustomerTickets } from './Tickets'
import { stageLabel } from '../lib/stages'
import { tStatus, t as tx, tf } from '../lib/i18n'
import { counterpartWords, supplierRatingLine } from '../lib/partyWords'
import { listHelp } from '../lib/help/fields'
import { FieldLabel } from '../components/FieldHelp'
import { customerRating } from '../lib/ratings'
import { Attachments, usePendingFiles } from '../components/Attachments'
import { ActiveToggle } from '../components/ActiveState'
import { KeptChange, MasterApproval } from '../components/MasterApproval'
import { keptItem, keptParty, salesmanNewOnServer, accountOnServer, groupCreateOnServer, groupUpdateOnServer, groupDeleteOnServer, compoundUnitOnServer, branchOnServer, branchEditOnServer, warehouseEditOnServer, contraOnServer, linkPartyOnServer, partyStageOnServer, renameAccountOnServer, saveItemOnServer, itemPaperOnServer, batchTrackingOnServer, savePartyOnServer, partyOpeningOnServer, unitOnServer, unlinkPartyOnServer, warehouseOnServer } from '../lib/server'
import { linkCounterpart, netBalance, postContra, syncCounterpart, unlinkCounterpart } from '../lib/counterparts'
import { scorecards } from '../lib/quality'
import { GradeChip } from './Docs'
import { ss } from '../lib/tenants'
import { useRef, useState } from 'react'
import { CustomFieldsSection } from '../components/Customize'
import { useApp } from '../lib/store'
import { addBranch, addItem, addParty, addWarehouse, customerDiscount, customerExposure, customerGroupOf, customerPriceList, dealValue, invoiceBalance, updateItem, updateParty } from '../lib/engine'
import { contacts } from '../lib/crm'
import { findPartyDupes } from '../lib/partyDupes'
import { ActivityPanel } from './Crm'
import { MergeButton, MergedNote } from './CustomerMore'
import { postOpeningBalances } from '../lib/tax'
import { addUnit, addCompoundUnit, setUnitUqc, compoundName, compoundUnits, packProblem, packSizes, resolveFactor, saveItemUnits, simpleUnits } from '../lib/units'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { ListSelect, listValues } from '../components/ListSelect'
import { NewList } from '../pages/Selling'
import { CustomerGroupForm } from '../pages/CustomerGroups'
import { Trash2 } from 'lucide-react'
import type { AccountType, Data, Item, ItemUnit, LeadStage, Party } from '../lib/types'
import { Drawer, Field, Section, StatusBadge, KV, Modal, missingFields } from '../components/ui'
import { categoryOptions, itemRequired, newItemStart, showsStockFields } from '../lib/itemChecks'
import { FormJump, FormSeg, type JumpSeg } from '../components/FormSegments'
import { CategorySelect } from '../components/CategorySelect'
import { ItemAttributes, ItemModeChoice, VariantBuilder } from '../components/ItemCatalogue'
import { createFamilyOnServer, itemPictureOnServer, removeItemPictureOnServer, unitUpdateOnServer } from '../lib/server'
import { PictureField, type PictureChange } from '../components/ItemPicture'
import { familyRows, previewProblems, type FamilyState } from '../lib/catalogue'
import { Btn, Actions } from './common'
import { afterMasterSave, markCreated, nextLine, offersAddAnother } from '../lib/masterSave'
import { useMasterDone } from '../components/justCreated'
import { PartyStart } from './PartyStart'
import { StatementButton } from './PartyStatement'
import { addDays, cx, fmtAED, fmtDate, today } from '../lib/util'
import { ORIGINS, postOpeningStock, salesmenOf, saveSalesman } from '../lib/trade'
import { BUSINESS_TYPES } from '../lib/salesperf'
import { SHEET_SIZES, paperFacts, setPaper, type PaperSpec } from '../lib/paper'
import { addAccountUnder, childGroups, createGroup, deleteGroup, groupById, groupOf, groupOptions, groupPath, suggestLedgerCode, updateAccount, updateGroup, type AccountGroup } from '../lib/coa'
import { CurrencySelect } from '../components/CurrencySelect'
import { callingCode, followCallingCode } from '../lib/callingCodes'
import { CT_MAX, MS_PREFIX, TRN_MAX, licenceExpiryNote, licenceExpiryState, partyShownName } from '../lib/partyRules'
import { LicenceWarning, PartyFinance } from './PartyFinance'
import { VAT_STATUSES, defaultVatStatus, emailProblem, followCurrency, foreignTaxLabel, partyMissing, partyProblems, phoneWarning, trnProblem, vatStatusOf, vatTreatmentFor, type PartyTab } from '../lib/partyRules'
import { allowedCurrencies, currencyOptions } from '../lib/currency'
import { AllowedCurrencies } from '../components/AllowedCurrencies'
import { currencyCode } from '../lib/util'
import type { VatStatus } from '../lib/types'
import { NEW_CUSTOMER_STAGE, customerStage } from '../lib/partyStage'
import { nationalPhone, phoneShown } from '../lib/phone'
import { CustomerPrices } from '../pages/CustomerPrices'

type ItemTab = 'basic' | 'units' | 'tracking' | 'opening' | 'more'
/** The emirate a UAE city is in, filled in when the city is picked (round 3, 13 Dec). */
const EMIRATE_OF_CITY: Record<string, string> = { Dubai: 'Dubai', 'Jebel Ali': 'Dubai', 'Abu Dhabi': 'Abu Dhabi', 'Al Ain': 'Abu Dhabi', Sharjah: 'Sharjah', Ajman: 'Ajman',
  'Umm Al Quwain': 'Umm Al Quwain', 'Ras Al Khaimah': 'Ras Al Khaimah', Fujairah: 'Fujairah' }
const EMIRATES = ['Abu Dhabi', 'Dubai', 'Sharjah', 'Ajman', 'Umm Al Quwain', 'Ras Al Khaimah', 'Fujairah'] as const
interface OsLine { wh: string; qty: string; rate: string; batch: string; expiry: string; mfg?: string }
export function ItemForm({ sku, pick, typed, family: startFamily }: { sku?: string; pick?: string; typed?: string; family?: boolean }) {
  const { idx, act, closeDrawer, setPicked, user, can, prefs, server, serverAct, toast } = useApp()
  const done = useMasterDone()
  const existing = sku ? idx.items.get(sku) : undefined
  // BRD v1.3, BR-79: the maker's data sheet or certificates, attached while the item is created (not in the quick popup)
  const att = usePendingFiles('stock')
  // opening stock can be entered here while the item has no stock movement yet (a new item, or one set up but never stocked)
  const stocked = !!existing && idx.data.movements.some(m => m.sku === existing.sku)
  const [osDate, setOsDate] = useState(today())
  // the stores this user may put stock in: their branches only, never a subcontractor's (UAT 8 Dec: location allocation)
  const myStores = idx.data.warehouses.filter(w => !w.subcontractor && (user.branches === 'all' || user.branches.includes(w.branchId)))
  const blankOs = (): OsLine => ({ wh: prefs.warehouse && prefs.warehouse !== 'all' && myStores.some(w => w.id === prefs.warehouse) ? prefs.warehouse : myStores[0]?.id ?? idx.data.warehouses[0]?.id ?? '', qty: '', rate: '', batch: '', expiry: '' })
  const [os, setOs] = useState<OsLine[]>(() => [blankOs()])
  const setOsLine = (i: number, p: Partial<OsLine>) => setOs(ls => ls.map((l, j) => (j === i ? { ...l, ...p } : l)))
  // opening stock by total: type the total, press Enter, and split it across stores in a small popup
  const [osTotal, setOsTotal] = useState('')
  const [split, setSplit] = useState<Record<string, string> | null>(null)
  const splitLeft = split ? Number(osTotal) - Object.values(split).reduce((t, v) => t + (Number(v) || 0), 0) : 0
  const openSplit = () => { const first = blankOs().wh; setSplit(Object.fromEntries(os.filter(l => Number(l.qty) > 0).map(l => [l.wh, l.qty]).concat(os.some(l => Number(l.qty) > 0) ? [] : [[first, osTotal]]))) }
  // each store keeps the rate already typed for it; a new store starts with the rate of the first line, which can then be changed
  const applySplit = () => { if (!split || splitLeft !== 0) return; const first = os.find(l => l.rate)?.rate ?? ''; const ls = Object.entries(split).filter(([, q]) => Number(q) > 0).map(([wh, qty]) => ({ ...blankOs(), wh, qty, rate: os.find(l => l.wh === wh && l.rate)?.rate ?? first })); setOs(ls.length ? ls : [blankOs()]); setSplit(null) }
  // round 3: a new item starts with no stock category or group chosen (it started on Lighting / Indoor Lighting)
  const [f, setF] = useState<Item>(existing ?? newItemStart({ typed }))
  // item catalogue (BR-16, BR-20): a new item is a simple item or a product family with variants picked on a preview
  const [mode, setMode] = useState<'simple' | 'variants'>(startFamily ? 'variants' : 'simple')
  const [fam, setFam] = useState<FamilyState>({ axes: [], edits: {} })
  // BR-59: the picture picked, replaced or removed on this form; sent once the item itself is saved
  const [pic, setPic] = useState<PictureChange>({ kind: 'keep' })
  // BR-88: the UQC of the stock unit and of each pack, typed on the item; saved on the unit itself (Units of Measure)
  const [uqcEd, setUqcEd] = useState<Record<string, string>>({})
  const uqcNow = (code: string) => simpleUnits(idx.data).find(u => u.code === code)?.uqc ?? ''
  const uqcOf = (code: string) => uqcEd[code] ?? uqcNow(code)
  const uqcChanged = Object.entries(uqcEd).filter(([c, v]) => c && v.trim().toUpperCase() !== uqcNow(c) && (c === f.uom || (f.uoms ?? []).some(u => u.uom === c)))
  const usersOf = (code: string) => idx.data.items.filter(i => i.uom === code || i.uoms?.some(u => u.uom === code)).length
  /** One-page item form (BR-85 to BR-87): bring a segment into view, as a tab used to be opened. */
  const goSeg = (k: ItemTab) => document.querySelector<HTMLElement>(`.drawer:last-of-type [data-seg="${k}"]`)?.scrollIntoView({ block: 'start' })
  const family = server && !existing && mode === 'variants'
  const s = (k: keyof Item) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(x => ({ ...x, [k]: ['cost', 'price', 'reorderLevel'].includes(k) ? Number(e.target.value) : e.target.value }))
  const cats = categoryOptions(idx.data.items), groups = [...new Set(idx.data.items.map(i => i.group))]
  const setUnit = (i: number, p: Partial<ItemUnit>) => setF(x => ({ ...x, uoms: (x.uoms ?? []).map((u, j) => (j === i ? { ...u, ...p } : u)) }))
  const showOs = !stocked && !f.hasVariants && !f.kind && can('inventory', 'post')
  const osLines = showOs ? os.filter(l => Number(l.qty) > 0) : []
  const osValue = osLines.reduce((t, l) => t + Number(l.qty) * (Number(l.rate) || 0), 0)
  // the opening rate is typed for each location, never taken from the standard cost unseen (UAT 8 Dec)
  const osNoRate = osLines.filter(l => l.rate.trim() === '')
  /** Send the picture change for a saved item. A failure is said, and the item stays saved. */
  const applyPicture = async (code: string) => {
    const c = pic
    if (c.kind === 'keep') return
    try {
      if (c.kind === 'new') await itemPictureOnServer(code, { fileName: c.fileName, picture: c.picture, thumb: c.thumb })
      else await removeItemPictureOnServer(code)
      setPic({ kind: 'keep' })
    } catch (e) { toast('err', `${code} ${tx('was saved, but its picture was not')}: ${(e as Error).message}`) }
  }
  /** again: "Save and add another" (round 7); Save itself closes onto the list, or puts the item on the document it was asked from. */
  const save = (again = false) => {
    if (osNoRate.length) { goSeg('opening'); toast('err', `Enter the opening rate for ${osNoRate.map(l => idx.whs.get(l.wh)?.name ?? l.wh).join(', ')}.`); return }
    if (server) {
      // required on the server build: a code, a name, the stock unit and, for a stock item, its stock category (round 2: a
      // service or non-stock item is never in stock, so its category is optional)
      // item catalogue (BR-15): Brand (a service exempt), SKU / Part Number, name, unit and, for a stock item, its category in the tree
      // owner's choice, 22 Dec (changes BR-84): Brand and Category are optional for every item
      const miss = missingFields(itemRequired({ sku: existing?.sku ?? f.sku, name: f.name, uom: f.uom, category: f.catId ?? (existing && !existing.catId ? f.category : ''), kind: family ? undefined : f.kind, catalogue: true }))
      if (miss.length) { toast('err', `Fill in the required fields: ${miss.join(', ')}.`); return }
      // a pack of 1 (or with no unit) was left out of the save while the save said it worked (Codex report): say so instead
      const packBad = packProblem(f.uom, f.uoms)
      if (packBad) { goSeg('units'); toast('err', packBad); return }
      if (family) { saveFamily(again); return }
      const code = (existing?.sku ?? f.sku).trim().toUpperCase()
      void serverAct(() => saveItemOnServer({ ...f, sku: code }, !existing, osLines.length ? { date: osDate, lines: osLines.map(l => ({ wh: l.wh, qty: Number(l.qty), cost: Number(l.rate) || 0, ...(f.batchTracked ? { batch: l.batch, mfg: l.mfg, expiry: l.expiry } : {}) })) } : undefined)
        // paper or board ticked (or unticked): its GSM and sheet size, with REAM and PLT packs, saved on the server too (full test, 9 Dec)
        .then(async r => { if (f.paper || existing?.paper) await itemPaperOnServer(code, f.paper ?? null); return r })
        // BR-88: a UQC typed on the item is saved on its unit, so every item using that unit shows it (and the e-invoice uses it)
        .then(async r => { for (const [c, v] of uqcChanged) await unitUpdateOnServer(c, { uqc: v }); setUqcEd({}); return r })
        // the picture, once the item is saved: a picture that cannot be saved never undoes the item (BR-59)
        .then(async r => { await applyPicture(code); return r }),
        `${existing ? tx('Item updated.') : tf('Item {code} created.', { code })}${osLines.length ? ` ${tf('Opening stock of {qty} {uom} posted.', { qty: osLines.reduce((t, l) => t + Number(l.qty), 0), uom: f.uom })}` : ''}${existing || pick || !again ? '' : nextLine('item')}`)
        .then(async r => { if (r) { if (!existing) await att.uploadTo('item', code); after(code, again) } })
      return
    }
    const { uoms, buyUom, sellUom, ...base } = f
    const opening = (d: Data, sku: string) => { if (osLines.length) postOpeningStock(d, { date: osDate, note: 'Entered on the item', lines: osLines.map(l => ({ sku, wh: l.wh, qty: Number(l.qty), cost: Number(l.rate) || 0, batch: base.batchTracked ? l.batch : undefined, expiry: base.batchTracked ? l.expiry || undefined : undefined })) }, user.id) }
    const withOs = osLines.length ? ` ${tf('Opening stock of {qty} {uom} posted ({value}).', { qty: osLines.reduce((t, l) => t + Number(l.qty), 0), uom: f.uom, value: fmtAED(osValue) })}` : ''
    const units = () => (d: Data, sku: string) => saveItemUnits(d, sku, (uoms ?? []).filter(u => u.uom || u.factor), buyUom, sellUom)
    const paper = (d: Data, sku: string) => { if (base.paper || existing?.paper) setPaper(d, sku, base.paper, user.id) }
    const ok = existing ? act(d => { updateItem(d, existing.sku, base); units()(d, existing.sku); paper(d, existing.sku); opening(d, existing.sku) }, `${tx('Item updated.')}${withOs}`) : act(d => { addItem(d, base); units()(d, f.sku.trim().toUpperCase()); paper(d, f.sku.trim().toUpperCase()); opening(d, f.sku.trim().toUpperCase()) }, `${tf('Item {code} created.', { code: f.sku.toUpperCase() })}${withOs}${pick || !again ? '' : nextLine('item')}`)
    if (ok) after(existing?.sku ?? f.sku.trim().toUpperCase(), again)
  }
  /** Round 7: once saved, the item goes on the document that asked for it; an edit closes onto what it was opened from
   *  (the item's panel or the list); a new one closes onto the list, on top, unless "Save and add another" was pressed. */
  const after = (code: string, again: boolean) => {
    const a = afterMasterSave({ pick, editing: !!existing, again })
    if (a === 'pick') { setPicked(pick!, code); closeDrawer() } else if (a === 'back') closeDrawer(); else if (a === 'again') next(); else done('items', code)
  }
  /** A product family and the variants left ticked on the preview, each its own stock item (BR-20). */
  const saveFamily = (again = false) => {
    const famIn = { sku: f.sku.trim().toUpperCase(), name: f.name.trim(), uom: f.uom, cost: String(f.cost || 0), price: String(f.price || 0) }
    const axes = fam.axes.filter(a => a.name.trim() && a.values.length)
    const rows = familyRows(famIn, fam).filter(r => r.on)
    if (!axes.length) { toast('err', 'Pick what varies and at least one value.'); return }
    if (!rows.length) { toast('err', 'Tick at least one variant to make.'); return }
    const probs = previewProblems(rows, idx.data, famIn.sku)
    if (Object.keys(probs).length) { toast('err', `Check the variants: ${[...new Set(Object.values(probs))].slice(0, 3).join('; ')}.`); return }
    const varying = axes.map(a => a.name.toLowerCase())
    void serverAct(() => createFamilyOnServer({ ...famIn, brand: f.brand ?? '', catId: f.catId || null, spec: Object.fromEntries(Object.entries(f.spec ?? {}).filter(([k]) => !varying.includes(k.toLowerCase()))),
      attributes: axes.map(a => ({ name: a.name.trim(), values: a.values.map(value => ({ value })) })),
      variants: rows.map(r => ({ values: r.values, sku: r.sku.trim().toUpperCase(), name: r.name.trim(), ...(r.barcode.trim() ? { barcode: r.barcode.trim() } : {}), uom: r.uom, cost: String(Number(r.cost) || 0), price: String(Number(r.price) || 0) })) })
      // the family's picture: each variant shows it until it has its own (BR-59)
      .then(async r => { await applyPicture(famIn.sku); return r }),
    r => `Family ${famIn.sku} created with ${r.made.length} variant${r.made.length === 1 ? '' : 's'}: ${r.made.join(', ')}.`)
      .then(async r => { if (!r) return; await att.uploadTo('item', famIn.sku); if (again) { setFam({ axes: [], edits: {} }); setMode('simple'); next() } else done('items', famIn.sku) })
  }
  /** "Save and add another" (round 7; before it, every Save from Masters, UAT 8 Dec): the form stays open, blank, for the next one. Unit, category and
   *  group stay as they were, since items are usually entered a category at a time. */
  const next = () => {
    setF(x => ({ sku: '', name: '', barcode: '', uom: x.uom, cost: 0, price: 0, reorderLevel: x.kind ? 0 : 10, category: x.category, group: x.group, ...(x.kind ? { kind: x.kind } : {}), ...(x.costCentre ? { costCentre: x.costCentre } : {}),
      // the brand and category stay too (items are usually entered a brand and category at a time)
      ...(x.brand ? { brand: x.brand } : {}), ...(x.catId ? { catId: x.catId } : {}) }))
    setOs([blankOs()]); setOsTotal(''); setSplit(null); setPic({ kind: 'keep' }); setUqcEd({})
    setTimeout(() => (document.querySelector('.drawer:last-of-type .drawer-body') as HTMLElement | null)?.scrollTo({ top: 0 }), 0)
    setTimeout(() => (document.querySelector('.drawer:last-of-type [data-testid="item-sku"]') as HTMLInputElement | null)?.focus(), 0)
  }
  const [more, setMore] = useState(!!pick)
  const createBtn = <Btn perm={['inventory', 'create']} variant="primary" onClick={() => save()} data-testid="item-save">{existing ? 'Save changes' : 'Save'}</Btn>
  // round 7: a new item from the list closes on Save; this keeps the form open for the next one
  const againBtn = offersAddAnother({ pick, editing: !!existing }) && <Btn perm={['inventory', 'create']} onClick={() => save(true)} data-testid="item-save-again">Save and add another</Btn>
  if (pick && !existing && !more) return (
    <Drawer quick title="New item" subtitle="Fill in the required fields; it is put on your line as soon as it is created." footer={<Actions><button className="link small" onClick={() => setMore(true)} data-testid="quick-more">{tx('More details')}</button>{createBtn}</Actions>}>
      <div className="form-grid flat" data-testid="quick-item">
        {server ? <>
          {/* BRD v1.3 BR-85: the same order as the full form: Part Number, Item Name, Barcode, Brand, Category, Picture; then the
              stock unit and prices. Brand (22 Dec) and Category are optional */}
          <Field label="SKU / Part Number" required><input value={f.sku} onChange={s('sku')} placeholder="e.g. LED-24" data-testid="item-sku" /></Field>
          <Field label="Item name" wide required><input value={f.name} onChange={s('name')} /></Field>
          <Field label="Barcode (optional)"><input value={f.barcode} onChange={s('barcode')} placeholder="Type or scan" data-testid="item-barcode" /></Field>
          <Field label="Brand" hint={tx('Optional. From the Brands list; + New adds one')}><ListSelect list="brand" noun="brand" value={f.brand ?? ''} onChange={v => setF(x => ({ ...x, brand: v || undefined }))} testid="item-brand" /></Field>
          <Field label="Category" hint={tx('Optional')}><CategorySelect value={f.catId ?? ''} onChange={v => setF(x => ({ ...x, catId: v }))} /></Field>
          <div className="field field-wide" data-label="Picture"><FieldLabel text="Picture" /><PictureField item={existing} change={pic} onChange={setPic} /></div>
          <Field label="Stock unit" required><MasterSelect kind="unit" noOpen value={f.uom} onChange={v => setF(x => ({ ...x, uom: v }))} testid="item-uom">{simpleUnits(idx.data).map(u => <option key={u.code} value={u.code}>{u.code} · {u.name}</option>)}</MasterSelect></Field>
          <Field label="Standard cost (AED)"><input type="number" min={0} step={0.01} value={f.cost} onChange={s('cost')} /></Field>
          <Field label="List price (AED)"><input type="number" min={0} step={0.01} value={f.price} onChange={s('price')} /></Field>
        </> : <>
        <Field label="SKU"><input value={f.sku} onChange={s('sku')} placeholder="e.g. LED-24" /></Field>
        <Field label="Stock unit"><MasterSelect kind="unit" noOpen value={f.uom} onChange={v => setF(x => ({ ...x, uom: v }))} testid="item-uom">{simpleUnits(idx.data).map(u => <option key={u.code} value={u.code}>{u.code} · {u.name}</option>)}</MasterSelect></Field>
        <Field label="Item name" wide><input value={f.name} onChange={s('name')} /></Field>
        <Field label="Stock group"><input list="groups" value={f.group} onChange={s('group')} /><datalist id="groups">{groups.map(c => <option key={c} value={c} />)}</datalist></Field>
        <Field label="Standard cost (AED)"><input type="number" min={0} step={0.01} value={f.cost} onChange={s('cost')} /></Field>
        <Field label="List price (AED)"><input type="number" min={0} step={0.01} value={f.price} onChange={s('price')} /></Field>
        <Field label="Barcode (optional)"><input value={f.barcode} onChange={s('barcode')} placeholder="Type or scan" data-testid="item-barcode" /></Field>
        </>}
      </div>
      {server && <ItemAttributes catId={f.catId} spec={f.spec} onChange={spec => setF(x => ({ ...x, spec }))} />}
      <p className="small muted quick-note" data-testid="quick-hint">{server ? 'Fields marked * are required. Packs, search aliases, opening stock and the rest are under More details, or later in Masters › Items.' : 'Fields marked * are required. Packs, part number, brand, opening stock and the rest are under More details, or later in Masters › Items.'}</p>
    </Drawer>
  )
  // BRD v1.3 BR-85 to BR-87 (14 Dec tabs replaced): the server form for an item is one page of headed segments in this order:
  // Item information (Part Number, Item Name with the description under it, Barcode, Brand, Category, Picture), Unit & Pack
  // (stock unit, packs and conversion, UQC: BR-88), Opening stock, then Tracking and More. A short jump bar stays at the top.
  // A product family and the demo build keep their own single page below.
  const paged = server && !family
  const packs = (f.uoms ?? []).filter(u => u.uom).length
  const segNote: Partial<Record<ItemTab, string>> = {
    units: packs ? String(packs) : '',
    tracking: f.batchTracked ? (f.hasExpiry || (f.shelfLifeDays ?? 0) > 0 ? 'Batch + expiry' : 'Batch') : f.serialTracked ? 'Serial' : '',
    opening: osLines.length ? `${osLines.reduce((t, l) => t + Number(l.qty), 0)} ${f.uom}` : '',
  }
  const showOpeningSeg = showOs || (stocked && !f.hasVariants && !f.kind)
  const segs: JumpSeg[] = ([['basic', 'Item information'], ['units', 'Unit & Pack'], ['opening', 'Opening stock'], ['tracking', 'Tracking'], ['more', 'More']] as [ItemTab, string][])
    .filter(([k]) => k !== 'tracking' || showsStockFields(f.kind)).filter(([k]) => k !== 'opening' || showOpeningSeg).map(([k, l]) => [k, l, segNote[k]])
  const descField = <Field label="Description" wide hint="Longer text for quotations and invoices; the name is used when blank"><textarea rows={2} value={f.description ?? ''} onChange={e => setF(x => ({ ...x, description: e.target.value }))} data-testid="item-desc" /></Field>
  const picField = <div className="field field-wide" data-label="Picture"><FieldLabel text="Picture" /><PictureField item={existing} change={pic} onChange={setPic} /></div>
  const reorderField = showsStockFields(f.kind) && <Field label="Reorder level"><input type="number" min={0} step={1} value={f.reorderLevel} onChange={s('reorderLevel')} /></Field>
  const binField = showsStockFields(f.kind) && <Field label="Shelf / bin" hint="Where it sits, e.g. A-02-1; blank: worked out from the category"><input value={f.bin ?? ''} onChange={e => setF(x => ({ ...x, bin: e.target.value.toUpperCase() || undefined }))} data-testid="item-bin" /></Field>
  const minPriceField = <Field label="Bottom price (AED)" hint="Lowest price per unit it may be sold at; blank = no floor"><input type="number" min={0} step={0.01} value={f.minPrice ?? ''} onChange={e => setF(x => ({ ...x, minPrice: e.target.value === '' ? undefined : Number(e.target.value) }))} data-testid="item-min-price" /></Field>
  const moreBody = <>
      <h3 className="form-sub">Reporting</h3>
      <p className="small muted">Used to group and filter the sales reports, such as Brand Wise or Department Wise.</p>
      <div className="form-grid">
        {/* item catalogue (BR-13, BR-14): Brand is at the top now and Item type is off the form (its value stays on the item) */}
        {server && ([['division', 'Division', 'division'], ['department', 'Department', 'department']] as const).map(([k, label, list]) =>
          <Field key={k} label={label}><ListSelect list={list} value={f[k] ?? ''} onChange={v => setF(x => ({ ...x, [k]: v || undefined }))} testid={`item-${k}`} /></Field>)}
        {server && (idx.data.lists?.defs ?? []).filter(l => l.custom && l.active && l.appliesTo.includes('item')).map(l =>
          <Field key={l.list} label={l.label} helpId={`list:${l.list}`} help={listHelp(l.label)}><ListSelect list={l.list} value={f.fields?.[l.list] ?? ''} onChange={v => setF(x => ({ ...x, fields: { ...(x.fields ?? {}), [l.list]: v } }))} testid={`item-f-${l.list}`} /></Field>)}
        {([['brand', 'Brand'], ['division', 'Division'], ['department', 'Department'], ['itemType', 'Item type'], ['color', 'Colour'], ['finish', 'Finish'], ['size', 'Size']] as const).filter(([k]) => !server || ['color', 'size'].includes(k)).map(([k, label]) => {
          const opts = [...new Set(idx.data.items.map(i => i[k]).filter(Boolean))] as string[]
          return <Field key={k} label={label}><input list={`item-${k}-list`} value={f[k] ?? ''} onChange={e => setF(x => ({ ...x, [k]: e.target.value.trim() ? e.target.value : undefined }))} data-testid={`item-${k}`} /><datalist id={`item-${k}-list`}>{opts.map(o => <option key={o} value={o} />)}</datalist></Field>
        })}
      </div>
      {server && <>
        {/* BR-12: one visible SKU / Part Number; the maker's code and the old system code stay as codes search finds it by */}
        <h3 className="form-sub">Search aliases</h3>
        <p className="small muted">Other codes the item is known by. Search and scanning find it by them; documents use the SKU / Part Number.</p>
        <div className="form-grid">
          <Field label="Maker's code (alias)" hint="Maker's or supplier's part number"><input value={f.partNumber ?? ''} onChange={e => setF(x => ({ ...x, partNumber: e.target.value }))} placeholder="e.g. PH-929002" data-testid="item-part" /></Field>
          <Field label="Old code (alias)" hint="Its code in the old system (e.g. Tally)"><input value={f.oldCode ?? ''} onChange={e => setF(x => ({ ...x, oldCode: e.target.value }))} data-testid="item-old-code" /></Field>
        </div>
      </>}
      <h3 className="form-sub">Customs</h3>
      <div className="form-grid">
        <Field label="HS code" hint="Customs tariff code, e.g. 9405.11.00"><input value={f.hsCode ?? ''} onChange={e => setF(x => ({ ...x, hsCode: e.target.value.trim() || undefined }))} placeholder="0000.00.00" data-testid="item-hs" /></Field>
        <Field label="Country of origin">{server
          // on the server: the Countries master as well, with "+ New country…" like the customer's country (UI gap audit)
          ? <ListSelect list="country" extra={ORIGINS} value={f.origin ?? ''} onChange={v => setF(x => ({ ...x, origin: v || undefined }))} testid="item-origin" noun="country" />
          : <select value={f.origin ?? ''} onChange={e => setF(x => ({ ...x, origin: e.target.value || undefined }))} data-testid="item-origin"><option value="">Not set</option>{ORIGINS.map(([c, n]) => <option key={c} value={c}>{n} ({c})</option>)}</select>}</Field>
      </div>
  </>
  const unitsBody = <>
      <h3 className="form-sub">Units: bigger packs it is bought, sold or counted in</h3>
      <p className="small muted">Stock is always kept in {f.uom || 'the stock unit'}. Add each pack with how many {f.uom} it holds, for example BOX of 24 and CTN of 240 (a carton of 10 boxes). A pack can have its own barcode and its own selling price.</p>
      <table className="dt compact-table unit-edit" data-testid="item-units"><thead><tr><th>{tx('Unit')}</th>{paged && <th>{tx('UQC')}</th>}<th className="num">Holds ({f.uom})</th><th>{tx('Barcode')}</th><th className="num">{tx('Price (AED)')}</th><th aria-label="Remove" /></tr></thead>
        <tbody>{(f.uoms ?? []).map((u, i) => <tr key={i}>
          <td><MasterSelect kind="unit" noOpen value={u.uom} onChange={v => setUnit(i, { uom: v, ...(!u.factor && resolveFactor(idx.data, v, f.uom) ? { factor: resolveFactor(idx.data, v, f.uom)! } : {}) })} aria-label={`Unit ${i + 1}`} testid={`iu-uom-${i}`}><option value="">Choose…</option>{simpleUnits(idx.data).filter(x => x.code !== f.uom).map(x => { const ks = packSizes(idx.data, x.code, f.uom); return <option key={x.code} value={x.code}>{x.code} · {x.name}{ks.length ? ` (compound: ${ks.join(' or ')} ${f.uom})` : ''}</option> })}</MasterSelect></td>
          {paged && <td><input value={u.uom ? uqcOf(u.uom) : ''} disabled={!u.uom} maxLength={10} placeholder={u.uom ? 'e.g. BX' : ''} onChange={e => setUqcEd(x => ({ ...x, [u.uom]: e.target.value.toUpperCase().slice(0, 10) }))} aria-label={`${u.uom || 'Unit'} UQC`} data-testid={`iu-uqc-${i}`} /></td>}
          <td className="num"><input type="number" min={2} step={1} value={u.factor || ''} onChange={e => setUnit(i, { factor: Math.floor(Number(e.target.value)) })} aria-label={`${u.uom || 'Unit'} holds`} data-testid={`iu-factor-${i}`} list={u.uom && f.uom && packSizes(idx.data, u.uom, f.uom).length > 1 ? `iu-sizes-${i}` : undefined} />
            {u.uom && f.uom && packSizes(idx.data, u.uom, f.uom).length > 1 && <><datalist id={`iu-sizes-${i}`}>{packSizes(idx.data, u.uom, f.uom).map(k => <option key={k} value={k} />)}</datalist>
              <span className="pack-sizes" data-testid={`iu-sizes-${i}`}>{packSizes(idx.data, u.uom, f.uom).map(k => <button key={k} type="button" className={`link small${u.factor === k ? ' on' : ''}`} aria-pressed={u.factor === k} onClick={() => setUnit(i, { factor: k })} data-testid={`iu-size-${i}-${k}`}>{k}</button>)}</span></>}</td>
          <td><input value={u.barcode ?? ''} onChange={e => setUnit(i, { barcode: e.target.value })} aria-label={`${u.uom || 'Unit'} barcode`} data-testid={`iu-barcode-${i}`} /></td>
          <td className="num"><input type="number" min={0} step={0.01} value={u.price ?? ''} placeholder={u.factor ? String(Math.round(f.price * u.factor * 100) / 100) : ''} onChange={e => setUnit(i, { price: e.target.value === '' ? undefined : Number(e.target.value) })} aria-label={`${u.uom || 'Unit'} price`} data-testid={`iu-price-${i}`} /></td>
          <td><button className="icon-btn" aria-label={`Remove ${u.uom || 'unit'}`} onClick={() => setF(x => ({ ...x, uoms: (x.uoms ?? []).filter((_, j) => j !== i) }))}><Trash2 size={15} /></button></td>
        </tr>)}</tbody></table>
      <div className="inline-form"><button className="link small" onClick={() => setF(x => ({ ...x, uoms: [...(x.uoms ?? []), { uom: '', factor: 0 }] }))} data-testid="iu-add">Add a unit</button></div>
      {(f.uoms ?? []).length > 0 && <div className="form-grid">
        <Field label="Buy in" hint="Purchase orders and requests start in this unit"><select value={f.buyUom ?? f.uom} onChange={e => setF(x => ({ ...x, buyUom: e.target.value }))} data-testid="item-buy-uom">{[f.uom, ...(f.uoms ?? []).map(u => u.uom).filter(Boolean)].map(u => <option key={u}>{u}</option>)}</select></Field>
        <Field label="Sell in" hint="Quotations and sales orders start in this unit"><select value={f.sellUom ?? f.uom} onChange={e => setF(x => ({ ...x, sellUom: e.target.value }))} data-testid="item-sell-uom">{[f.uom, ...(f.uoms ?? []).map(u => u.uom).filter(Boolean)].map(u => <option key={u}>{u}</option>)}</select></Field>
      </div>}
  </>
  const trackingBody = <>
      {!paged && <h3 className="form-sub">Tracking</h3>}
      <div className="form-grid">
        <label className="check-row"><input type="checkbox" checked={!!f.batchTracked} onChange={e => setF(x => ({ ...x, batchTracked: e.target.checked, ...(e.target.checked ? {} : { hasExpiry: false }) }))} data-testid="item-batch" /> Track by batch (lot)</label>
        {f.batchTracked && <label className="check-row"><input type="checkbox" checked={!!f.hasExpiry || (f.shelfLifeDays ?? 0) > 0} onChange={e => setF(x => ({ ...x, hasExpiry: e.target.checked, ...(e.target.checked ? {} : { shelfLifeDays: 0 }) }))} data-testid="item-expiry" /> Batches have manufacturing and expiry dates</label>}
        {server && f.batchTracked && idx.data.company.batchTracking === false && <p className="small warn-text" data-testid="item-batch-off">Batch tracking is off for the company.{can('settings', 'create')
          ? <> <button className="link small" onClick={() => void serverAct(() => batchTrackingOnServer(true), 'Batch and expiry tracking switched on for the company.')} data-testid="item-batch-on">{tx('Switch it on')}</button></>
          : ' Ask an administrator to switch it on.'}</p>}
        <Field label="Shelf life (days)" hint="0 or blank: lots do not expire"><input type="number" min={0} value={f.shelfLifeDays ?? ''} disabled={!f.batchTracked} onChange={e => setF(x => ({ ...x, shelfLifeDays: Number(e.target.value) || 0 }))} data-testid="item-shelf" /></Field>
        <label className="check-row"><input type="checkbox" checked={!!f.serialTracked} onChange={e => setF(x => ({ ...x, serialTracked: e.target.checked }))} data-testid="item-serial" /> Track each unit by serial number</label>
        <Field label="Serial prefix"><input value={f.serialPrefix ?? ''} disabled={!f.serialTracked} placeholder={f.sku.replace(/[^A-Z0-9]/gi, '')} onChange={e => setF(x => ({ ...x, serialPrefix: e.target.value.toUpperCase() }))} /></Field>
      </div>
  </>
  const openingBody = <>
      {showOs && <>
        {!paged && <h3 className="form-sub">Opening stock</h3>}
        <p className="small muted">Stock of this item you already hold on your go-live date, by location. It is valued at the rate you enter for each location and posted against Opening Balance Equity when you save. Leave it blank if you hold none. For many items at once use Inventory › Opening Stock or Settings › Data Import.</p>
        <div className="form-grid"><Field label="Opening date" hint="Your go-live date"><input type="date" value={osDate} onChange={e => setOsDate(e.target.value)} data-testid="item-os-date" /></Field>
          <Field label={`Total quantity (${f.uom || 'units'})`} hint="Type the total and press Enter to split it across your stores"><input type="number" min={0} step={1} value={osTotal} onChange={e => setOsTotal(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && Number(osTotal) > 0) { e.preventDefault(); openSplit() } }} data-testid="item-os-total" /></Field>
          {Number(osTotal) > 0 && myStores.length > 1 && <div className="field os-split-open"><button type="button" className="btn" onClick={openSplit} data-testid="item-os-split">{tx('Split across stores')}</button></div>}</div>
        {split && <Modal title={`Split ${osTotal} ${f.uom} across stores`} onClose={() => setSplit(null)} actions={<>
          <Btn onClick={() => setSplit(null)}>Cancel</Btn>
          <Btn variant="primary" disabled={splitLeft !== 0} onClick={applySplit} data-testid="os-split-ok">Use this split</Btn></>}>
          <div data-testid="os-split">
            <table className="dt compact-table"><thead><tr><th>{tx('Store')}</th><th className="num">{tx('Quantity')}</th></tr></thead>
              <tbody>{myStores.map((w, i) => <tr key={w.id}><td>{w.name}</td><td className="num"><input type="number" min={0} step={1} value={split[w.id] ?? ''} autoFocus={i === 0}
                onChange={e => setSplit(x => ({ ...x, [w.id]: e.target.value }))} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (splitLeft === 0) applySplit(); else (e.currentTarget.closest('tr')?.nextElementSibling?.querySelector('input') as HTMLInputElement | null)?.focus() } }}
                aria-label={`Quantity at ${w.name}`} data-testid={`os-split-${w.id}`} /></td></tr>)}</tbody></table>
            <p className={cx('small', splitLeft !== 0 && 'neg')} data-testid="os-split-left">{splitLeft === 0 ? 'All allocated. Press Enter or Use this split.' : splitLeft > 0 ? `${splitLeft} ${f.uom} still to place.` : `${-splitLeft} ${f.uom} more than the total.`}</p>
          </div>
        </Modal>}
        <table className="dt compact-table item-os" data-testid="item-os"><thead><tr><th>{tx('Location')}</th><th className="num">Quantity ({f.uom || 'units'})</th><th className="num">{tx('Rate (AED)')}</th>{f.batchTracked && <><th>{tx('Batch no.')}</th><th>{tx('Made on')}</th><th>{tx('Expiry')}</th></>}<th className="num">{tx('Value')}</th><th aria-label="Remove" /></tr></thead>
          <tbody>{os.map((l, i) => <tr key={i}>
            <td><MasterSelect kind="warehouse" newOnServer value={l.wh} onChange={v => setOsLine(i, { wh: v })} aria-label={`Opening location ${i + 1}`} testid={`item-os-wh-${i}`}>{myStores.concat(myStores.some(w => w.id === l.wh) ? [] : idx.data.warehouses.filter(w => w.id === l.wh)).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></td>
            <td className="num"><input type="number" min={0} step={1} value={l.qty} onChange={e => setOsLine(i, { qty: e.target.value })} aria-label={`Opening quantity ${i + 1}`} data-testid={`item-os-qty-${i}`} /></td>
            <td className="num"><input type="number" min={0} step={0.01} value={l.rate} placeholder="Rate" onChange={e => setOsLine(i, { rate: e.target.value })} aria-label={`Opening rate ${i + 1}`} data-testid={`item-os-rate-${i}`} /></td>
            {f.batchTracked && <><td><input value={l.batch} onChange={e => setOsLine(i, { batch: e.target.value })} placeholder="e.g. LOT-2411" aria-label={`Opening batch ${i + 1}`} data-testid={`item-os-batch-${i}`} /></td>
              <td><input type="date" value={l.mfg ?? ''} onChange={e => setOsLine(i, { mfg: e.target.value })} aria-label={`Opening manufacturing date ${i + 1}`} data-testid={`item-os-mfg-${i}`} /></td>
              <td><input type="date" value={l.expiry} onChange={e => setOsLine(i, { expiry: e.target.value })} aria-label={`Opening expiry ${i + 1}`} data-testid={`item-os-exp-${i}`} /></td></>}
            <td className="num">{Number(l.qty) > 0 && l.rate !== '' ? fmtAED(Number(l.qty) * (Number(l.rate) || 0)) : ''}</td>
            <td>{os.length > 1 && <button className="icon-btn" aria-label={`Remove opening line ${i + 1}`} onClick={() => setOs(ls => ls.filter((_, j) => j !== i))}><Trash2 size={15} /></button>}</td>
          </tr>)}</tbody></table>
        {/* 13 Dec (owner): an ordinary item is split across stores with the total above, so only a batch item adds lines here */}
        <div className="inline-form">{f.batchTracked && <button className="link small" onClick={() => setOs(ls => [...ls, blankOs()])} data-testid="item-os-add">{tx('Add another batch')}</button>}{osLines.length > 0 && <span className="small muted">{f.batchTracked ? ' · ' : ''}Total {fmtAED(osValue)}</span>}</div>
      </>}
      {stocked && !f.hasVariants && <p className="small muted" data-testid="item-os-done">This item already has stock movements. Bring in more opening stock from Inventory › Opening Stock, or correct quantities with a stock count.</p>}
  </>
  // BR-88: the UQC belongs to the unit, so a change here changes Units of Measure for every item that uses it
  const uqcNoteText = uqcChanged.length ? uqcChanged.map(([c]) => tf('Saving changes the UQC of {unit} in Units of Measure, for every item that uses {unit} ({n} now).', { unit: c, n: String(usersOf(c)) })).join(' ') : ''
  if (paged) return (
    <Drawer full={!pick} quick={!!pick} big={!!pick} cancel={!pick && !existing} title={existing ? `Edit ${existing.sku}` : 'New item'} subtitle={pick && !existing ? 'Fields marked * are required; the item is put on your line as soon as it is saved.' : undefined} footer={<Actions>{pick && !existing && <button className="link small" onClick={() => setMore(false)} data-testid="quick-less">{tx('Required fields only')}</button>}{againBtn}{createBtn}</Actions>}>
      {/* the jump buttons keep the old tab test ids (item-form-tab-<segment>): pressing one brings its segment into view */}
      <FormJump segs={segs} testidPrefix="item-form-tab" />
      {existing && server && <KeptChange kind="item" id={existing.sku} fill={r => setF(x => keptItem(x, r))} />}
      <FormSeg id="basic" title="Item information">
        <div className="form-grid">
          <Field label="SKU / Part Number" required hint="One code for the item. The maker's code and old code are search aliases under More"><input value={f.sku} disabled={!!existing} onChange={s('sku')} placeholder="e.g. LED-24" data-testid="item-sku" /></Field>
          <Field label="Item name" wide required><input value={f.name} onChange={s('name')} /></Field>
          {descField}
          <Field label="Barcode (optional)" hint="Type it or scan with a keyboard-style scanner"><input value={f.barcode} onChange={s('barcode')} placeholder="e.g. 100004" data-testid="item-barcode" /></Field>
          {/* optional for every item (owner's choice, 22 Dec; changes BR-84) */}
          <Field label="Brand" hint={f.kind ? tx('Optional for a service or non-stock item') : existing && !existing.brand ? tx('Optional. No brand yet: items with no brand show as "No brand" in the stock reports') : tx('Optional. From the Brands list; + New adds one')}><ListSelect list="brand" noun="brand" value={f.brand ?? ''} onChange={v => setF(x => ({ ...x, brand: v || undefined }))} testid="item-brand" /></Field>
          <Field label="Category" hint={existing && !existing.catId && existing.category ? `Was ${[existing.category, existing.group].filter(Boolean).join(' › ')}` : tx('Optional')}><CategorySelect value={f.catId ?? ''} onChange={v => setF(x => ({ ...x, catId: v }))} /></Field>
          {picField}
        </div>
        <div className="form-grid">
          {!existing && !pick && <ItemModeChoice mode={mode} onChange={setMode} />}
          <Field label="What it is" hint={f.kind === 'service' ? 'Labour, installation, delivery: sold, never in stock' : f.kind === 'nonstock' ? 'Bought and sold but not counted in stock' : 'Counted in stock, by store'}>
            <select value={f.kind ?? ''} disabled={!!existing && stocked} onChange={e => setF(x => ({ ...x, kind: (e.target.value || undefined) as Item['kind'], ...(e.target.value ? { reorderLevel: 0, batchTracked: false, hasExpiry: false, bin: undefined, serialTracked: false, serialPrefix: undefined } : {}) }))} data-testid="item-kind">
              <option value="">Stock item</option><option value="service">Service</option><option value="nonstock">Non-stock item</option>
            </select></Field>
          <Field label="Standard cost (AED)"><input type="number" min={0} step={0.01} value={f.cost} onChange={s('cost')} /></Field>
          <Field label="List price (AED)"><input type="number" min={0} step={0.01} value={f.price} onChange={s('price')} /></Field>
        </div>
        <ItemAttributes catId={f.catId} spec={f.spec} onChange={spec => setF(x => ({ ...x, spec }))} />
      </FormSeg>
      <FormSeg id="units" title="Unit & Pack">
        <div className="form-grid">
          <Field label="Stock unit" required hint="The smallest unit you count, such as PCS"><MasterSelect kind="unit" noOpen value={f.uom} disabled={!!existing} onChange={v => setF(x => ({ ...x, uom: v }))} testid="item-uom">{simpleUnits(idx.data).map(u => <option key={u.code} value={u.code}>{u.code} · {u.name}</option>)}</MasterSelect></Field>
          <Field label="UQC" hint={tx('Unit Quantity Code of the stock unit, for e-invoices')}><input value={f.uom ? uqcOf(f.uom) : ''} disabled={!f.uom} maxLength={10} placeholder="e.g. H87" onChange={e => setUqcEd(x => ({ ...x, [f.uom]: e.target.value.toUpperCase().slice(0, 10) }))} data-testid="item-uqc" /></Field>
        </div>
        {unitsBody}
        {uqcNoteText && <p className="small warn-text" data-testid="item-uqc-note">{uqcNoteText}</p>}
      </FormSeg>
      {showOpeningSeg && <FormSeg id="opening" title="Opening stock">{openingBody}</FormSeg>}
      {showsStockFields(f.kind) && <FormSeg id="tracking" title="Tracking">{trackingBody}</FormSeg>}
      <FormSeg id="more" title="More" testid="item-more">
        <h3 className="form-sub">Stock and selling</h3>
        <div className="form-grid">{reorderField}{binField}{minPriceField}</div>
        {moreBody}
        <PaperFields spec={f.paper} uom={f.uom} onChange={paper => setF(x => ({ ...x, paper }))} />
      </FormSeg>
      {/* round 7: the documents dropbox (BR-79) at the end of the one-page item form (BR-85), as on the customer form */}
      {!existing && !pick && att.picker}
    </Drawer>
  )
  return (
    <Drawer full={!pick} quick={!!pick} big={!!pick} cancel={!pick && !existing} title={existing ? `Edit ${existing.sku}` : 'New item'} subtitle={pick && !existing ? 'Fields marked * are required; the item is put on your line as soon as it is saved.' : undefined} footer={<Actions>{pick && !existing && <button className="link small" onClick={() => setMore(false)} data-testid="quick-less">{tx('Required fields only')}</button>}{againBtn}{createBtn}</Actions>}>
      <div>
      <div className="form-grid">
        {server ? <>
          {/* the server build shows this page for a product family (a single item has the one-page form above). BR-85: Part
              Number, name and description, Brand, Category, picture. Brand (22 Dec) and Category are optional */}
          <Field label="SKU / Part Number" required hint={family ? "The family's own code; each variant gets its own below" : "One code for the item. The maker's code and old code are search aliases under More details"}><input value={f.sku} disabled={!!existing} onChange={s('sku')} placeholder="e.g. LED-24" data-testid="item-sku" /></Field>
          <Field label="Item name" wide required hint={family ? 'The family name, e.g. Faber Castell Ball Pen 1423' : undefined}><input value={f.name} onChange={s('name')} /></Field>
          {descField}
          <Field label="Brand" hint={tx('Optional. From the Brands list; + New adds one')}><ListSelect list="brand" noun="brand" value={f.brand ?? ''} onChange={v => setF(x => ({ ...x, brand: v || undefined }))} testid="item-brand" /></Field>
          <Field label="Category" hint={tx('Optional')}><CategorySelect value={f.catId ?? ''} onChange={v => setF(x => ({ ...x, catId: v }))} /></Field>
          {!existing && !pick && <ItemModeChoice mode={mode} onChange={setMode} />}
          {picField}
          <Field label="Stock unit" required hint="The smallest unit you count, such as PCS"><MasterSelect kind="unit" noOpen value={f.uom} disabled={!!existing} onChange={v => setF(x => ({ ...x, uom: v }))} testid="item-uom">{simpleUnits(idx.data).map(u => <option key={u.code} value={u.code}>{u.code} · {u.name}</option>)}</MasterSelect></Field>
        </> : <>
        <Field label="SKU" required={server}><input value={f.sku} disabled={!!existing} onChange={s('sku')} placeholder="e.g. LED-24" data-testid="item-sku" /></Field>
        <Field label="Part number" hint="Maker's or supplier's part number"><input value={f.partNumber ?? ''} onChange={e => setF(x => ({ ...x, partNumber: e.target.value }))} placeholder="e.g. PH-929002" data-testid="item-part" /></Field>
        <Field label="Old code" hint="Its code in the old system (e.g. Tally); search still finds it"><input value={f.oldCode ?? ''} onChange={e => setF(x => ({ ...x, oldCode: e.target.value }))} data-testid="item-old-code" /></Field>
        <Field label="Item name" wide required={server}><input value={f.name} onChange={s('name')} /></Field>
        <Field label="Description" wide hint="Longer text for quotations and invoices; the name is used when blank"><textarea rows={2} value={f.description ?? ''} onChange={e => setF(x => ({ ...x, description: e.target.value }))} data-testid="item-desc" /></Field>
        <Field label="Stock unit" required={server} hint="The smallest unit you count, such as PCS"><MasterSelect kind="unit" noOpen value={f.uom} disabled={!!existing} onChange={v => setF(x => ({ ...x, uom: v }))} testid="item-uom">{simpleUnits(idx.data).map(u => <option key={u.code} value={u.code}>{u.code} · {u.name}</option>)}</MasterSelect></Field>
        </>}
        {server && !family && <Field label="What it is" hint={f.kind === 'service' ? 'Labour, installation, delivery: sold, never in stock' : f.kind === 'nonstock' ? 'Bought and sold but not counted in stock' : 'Counted in stock, by store'}>
          <select value={f.kind ?? ''} disabled={!!existing && stocked} onChange={e => setF(x => ({ ...x, kind: (e.target.value || undefined) as Item['kind'], ...(e.target.value ? { reorderLevel: 0, batchTracked: false, hasExpiry: false, bin: undefined, serialTracked: false, serialPrefix: undefined } : {}) }))} data-testid="item-kind">
            <option value="">Stock item</option><option value="service">Service</option><option value="nonstock">Non-stock item</option>
          </select></Field>}
        {/* item catalogue (BR-14, BR-17): on the server the category tree above replaces stock category and group, and cost centre
            is no longer on the form; the values stay on the item and in every report */}
        {!server && <>
        <Field label="Stock category"><input list="cats" value={f.category} onChange={s('category')} /><datalist id="cats">{cats.map(c => <option key={c} value={c} />)}</datalist></Field>
        <Field label="Stock group"><input list="groups" value={f.group} onChange={s('group')} /><datalist id="groups">{groups.map(c => <option key={c} value={c} />)}</datalist></Field>
        </>}
        <Field label={family ? 'Standard cost (AED), each' : 'Standard cost (AED)'}><input type="number" min={0} step={0.01} value={f.cost} onChange={s('cost')} /></Field>
        <Field label={family ? 'List price (AED), each' : 'List price (AED)'}><input type="number" min={0} step={0.01} value={f.price} onChange={s('price')} /></Field>
        {!family && <>
        {reorderField}
        <Field label="Barcode (optional)" hint="Type it or scan with a keyboard-style scanner"><input value={f.barcode} onChange={s('barcode')} placeholder="e.g. 100004" data-testid="item-barcode" /></Field>
        {/* round 3: a service or non-stock item sits on no shelf, as it has no reorder level */}
        {binField}
        {minPriceField}
        </>}
      </div>
      {server && <ItemAttributes catId={f.catId} spec={f.spec} onChange={spec => setF(x => ({ ...x, spec }))} varying={family ? fam.axes.map(a => a.name) : []} />}
      {family && <VariantBuilder catId={f.catId} fam={{ sku: f.sku, name: f.name, uom: f.uom, cost: String(f.cost || 0), price: String(f.price || 0) }} state={fam} onChange={setFam} />}
      </div>
      {!family && <>
      <>
      {/* optional reporting and customs fields folded away on a new item, open when editing (usability audit UX-014) */}
      <details className="more-details" data-testid="item-more" open={!!existing || !!pick}>
      <summary data-testid="item-more-toggle">More details <span className="muted small">reporting, customs</span></summary>
      {moreBody}
      </details>
      <PaperFields spec={f.paper} uom={f.uom} onChange={paper => setF(x => ({ ...x, paper }))} />
      </>
      <div>
{unitsBody}
      </div>
      <div>
{trackingBody}
      </div>
      <div>
{openingBody}
      </div>
      </>}
      {!existing && !pick && att.picker}
    </Drawer>
  )
}

/** Paper or board: weight and sheet size, so reams, pallets and kilos convert by formula. */
function PaperFields({ spec, uom, onChange }: { spec?: PaperSpec; uom: string; onChange: (p?: PaperSpec) => void }) {
  const p = spec
  const set = (k: keyof PaperSpec) => (e: React.ChangeEvent<HTMLInputElement>) => p && onChange({ ...p, [k]: e.target.value === '' ? 0 : Number(e.target.value) })
  const ok = p && p.gsm > 0 && p.widthCm > 0 && p.lengthCm > 0 && p.sheetsPerReam > 0
  const f = ok ? paperFacts(p) : undefined
  return <>
    <h3 className="form-sub">Paper or board</h3>
    <label className="check-row"><input type="checkbox" checked={!!p} onChange={e => onChange(e.target.checked ? { gsm: 80, widthCm: 70, lengthCm: 100, sheetsPerReam: 500 } : undefined)} data-testid="item-paper" /> Paper or board kept in sheets: convert reams, pallets and kilos by GSM and sheet size</label>
    {p && <><div className="form-grid">
      <Field label="Weight (GSM)" hint="Grams per square metre"><input type="number" min={20} step={1} value={p.gsm || ''} onChange={set('gsm')} data-testid="paper-gsm" /></Field>
      <Field label="Standard size"><select value={SHEET_SIZES.find(z => z.w === p.widthCm && z.l === p.lengthCm)?.name ?? ''} onChange={e => { const z = SHEET_SIZES.find(x => x.name === e.target.value); if (z) onChange({ ...p, widthCm: z.w, lengthCm: z.l }) }} data-testid="paper-size"><option value="">Custom</option>{SHEET_SIZES.map(z => <option key={z.name}>{z.name}</option>)}</select></Field>
      <Field label="Width (cm)"><input type="number" min={1} step={0.1} value={p.widthCm || ''} onChange={set('widthCm')} data-testid="paper-w" /></Field>
      <Field label="Length (cm)"><input type="number" min={1} step={0.1} value={p.lengthCm || ''} onChange={set('lengthCm')} data-testid="paper-l" /></Field>
      <Field label="Sheets in a ream" hint="500 for paper, often 100 or 250 for board"><input type="number" min={1} step={1} value={p.sheetsPerReam || ''} onChange={set('sheetsPerReam')} data-testid="paper-ream" /></Field>
      <Field label="Reams on a pallet" hint="Blank if not sold by the pallet"><input type="number" min={0} step={1} value={p.reamsPerPallet || ''} onChange={set('reamsPerPallet')} data-testid="paper-pallet" /></Field>
    </div>
    {f && <p className="small paper-facts" data-testid="paper-facts">One sheet weighs <b>{f.sheetGrams} g</b>, a ream of {p.sheetsPerReam} <b>{f.reamKg} kg</b>{f.palletKg ? <>, a pallet <b>{f.palletKg} kg</b></> : null}. A tonne is about <b>{f.sheetsPerTonne.toLocaleString('en-US')} sheets</b> ({f.reamsPerTonne} reams). Stock stays in {uom}; REAM{p.reamsPerPallet ? ' and PLT' : ''} are added as packs, and you can type “250 KG” or “1.5 MT” on any order line.</p>}</>}
  </>
}

const STAGES: LeadStage[] = ['Lead', 'Qualified', 'Customer', 'Inactive']
/** BRD BR-05: lead stage is left off the customer profile (it stays on the record and in CRM). */
const SLIM_CUSTOMER = true
export function PartyForm({ type, id, pick, typed, trn }: { type: 'customers' | 'suppliers'; id?: string; pick?: string; typed?: string; trn?: string }) {
  const { idx, act, openDrawer, closeDrawer, setPicked, user, can, server, serverAct, toast } = useApp()
  const done = useMasterDone()
  const existing = id ? idx.data[type].find(p => p.id === id) : undefined
  // BRD v1.3, BR-79: the trade licence, credit terms form and other papers, attached while the party is created. The quick
  // "+ New" popup on a document keeps its short required-fields view.
  const att = usePendingFiles('party')
  const docsNew = !existing && !pick ? att.picker : null
  // round 3 (13 Dec), server build: a party carries its VAT status (worked out for a record saved before it) and the calling code of its country
  const [f, setF] = useState<Omit<Party, 'id' | 'code'>>(() => {
    const start: Omit<Party, 'id' | 'code'> = existing ?? { name: typed?.trim() ?? '', contact: '', phone: '', email: '', city: 'Dubai', trn: trn ?? '', creditDays: 30, stage: type === 'customers' ? NEW_CUSTOMER_STAGE : undefined }
    if (!server) return start
    const vs = vatStatusOf(start)
    return { ...start, vatStatus: vs, vatTreatment: vatTreatmentFor(vs, type), phoneCode: start.phoneCode || callingCode(start.country ?? 'AE'), country: start.country ?? 'AE', ...((start.country ?? 'AE') === 'AE' && !start.state?.trim() ? { state: EMIRATE_OF_CITY[start.city] ?? '' } : {}) }
  })
  // a record saved before round 3 opens with what it still needs marked; a new one once Save has been pressed
  const [tried, setTried] = useState(!!existing)
  const statusTouched = useRef(false)
  const s = (k: keyof Party) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(x => ({ ...x, [k]: k === 'creditDays' || k === 'creditLimit' ? Number(e.target.value) : k === 'priceListId' ? (e.target.value || undefined) : e.target.value }))
  const label = type === 'customers' ? 'customer' : 'supplier'
  const hasOpening = !!existing && (type === 'customers' ? idx.data.invoices.some(i => i.customerId === existing.id && i.opening) : idx.data.bills.some(b => b.supplierId === existing.id && b.opening))
  const [ob, setOb] = useState({ amount: 0, date: idx.data.openingBatches?.[0]?.date ?? today(), ref: '', dueDays: existing?.creditDays ?? 30 })
  const myBranches = idx.data.branches.filter(b => user.branches === 'all' || user.branches.includes(b.id))
  const [obBranch, setObBranch] = useState(myBranches[0]?.id ?? '')
  const [newPl, setNewPl] = useState<{ typed?: string } | null>(null)
  const plRef = useRef<HTMLSelectElement>(null)
  const [newGrp, setNewGrp] = useState<{ typed?: string } | null>(null)
  const grpRef = useRef<HTMLSelectElement>(null)
  const postOb = (d: Data, pid: string) => {
    if (!(ob.amount > 0)) return
    const ref = ob.ref.trim() || `OPENING-${d[type].find(x => x.id === pid)?.code ?? ''}`
    const row = { ref, date: ob.date, dueDate: addDays(ob.date, ob.dueDays), amount: ob.amount }
    postOpeningBalances(d, { date: ob.date, accounts: [], invoices: type === 'customers' ? [{ customerId: pid, ...row }] : [], bills: type === 'suppliers' ? [{ supplierId: pid, ...row }] : [] }, user.id)
  }
  // the same TRN on another of the same kind stops the save; a matching phone or email is only said (duplicate check, 11 Dec)
  const dupes = findPartyDupes(idx.data[type], f, existing)
  const dupeNote = (dupes.trn || dupes.phone || dupes.email) && <div className="small" data-testid="party-dupes">
    {dupes.trn && <p className="bad-text" data-testid="party-dupe-trn">TRN {f.trn.trim()} is already on {label} {dupes.trn.code} · {dupes.trn.name}, so this one can't be saved. <button className="link small" onClick={() => openDrawer({ kind: 'party', type, id: dupes.trn!.id })} data-testid="party-dupe-open">Open {dupes.trn.code}</button></p>}
    {dupes.phone && <p className="warn-text" data-testid="party-dupe-phone">This phone is also on {label} {dupes.phone.code} · {dupes.phone.name}. Save only if this is a different company.</p>}
    {dupes.email && <p className="warn-text" data-testid="party-dupe-email">This email is also on {label} {dupes.email.code} · {dupes.email.name}. Save only if this is a different company.</p>}
  </div>
  /** again: "Save and add another" (round 7); Save itself closes onto the list, or picks the party on the document it was asked from. */
  const save = (again = false) => {
    if (dupes.trn) { toast('err', `TRN ${f.trn.trim()} is already on ${label} ${dupes.trn.code} · ${dupes.trn.name}.`); return }
    if (server) {
      // required on the server build: who they are, how to reach them, and what their VAT status needs (round 3, 13 Dec)
      const miss = partyMissing(f, type)
      if (miss.length) { setTried(true); toast('err', `Fill in the required fields: ${[...new Set(miss.map(m => m.label))].join(', ')}.`); return }
      const probs = partyProblems(f)
      if (probs.length) { setTried(true); toast('err', probs[0]); return }
      // BRD BR-10: a Designated Zone customer needs its Free Zone Number
      if (type === 'customers' && f.partyZone === 'designated_zone' && !f.freeZoneNo?.trim()) { toast('err', 'Enter the Free Zone Number: it is needed for a Designated Zone party.'); return }
      const withOb = !hasOpening && ob.amount > 0 && can('finance', 'post')
      void serverAct(async () => {
        // the form says the currency outright, the base one included, so a party moved back to AED is saved as AED
        // round 8: no trunk 0 after the calling code
        const r = await savePartyOnServer(type, existing?.id, { ...f, phone: nationalPhone(f.phone, f.phoneCode), currency: f.currency || currencyCode() })
        // the opening balance goes in right after the party is saved, from the same form
        const o = withOb && !(r as { waiting?: unknown }).waiting ? await partyOpeningOnServer(type, r.id, { amount: ob.amount, date: ob.date, ref: ob.ref, dueDays: ob.dueDays, branchId: obBranch }) : undefined
        return { ...r, ob: o?.docNo, obLater: withOb && !o }
      }, r => `${existing ? tx('Saved.') : tf(`New ${label} created: {name}.`, { name: f.name.trim() })}${r.ob ? ` ${tf('Opening balance posted ({doc}).', { doc: r.ob })}` : r.obLater ? ` ${tx('The opening balance is not entered yet: enter it once this is approved.')}` : ''}${existing || pick || !again ? '' : nextLine(label)}`)
        .then(async r => { if (r) { if (!existing && !pick) await att.uploadTo(type === 'customers' ? 'customer' : 'supplier', r.id); after(r.id, again) } })
      return
    }
    let newId = id ?? ''
    // round 7: the message names the new customer or supplier
    const fp = { ...f, phone: nationalPhone(f.phone, f.phoneCode) }
    const ok = existing ? act(d => { updateParty(d, type, existing.id, fp); syncCounterpart(d, type, existing.id); if (!hasOpening) postOb(d, existing.id) }, tx('Saved.')) : act(d => { newId = addParty(d, type, fp).id; postOb(d, newId) }, `${tf(`New ${label} created: {name}.`, { name: f.name.trim() })}${ob.amount > 0 ? ` ${tf('Opening balance of {amount} posted.', { amount: fmtAED(ob.amount) })}` : ''}${pick || !again ? '' : nextLine(label)}`)
    if (ok) after(newId, again)
  }
  /** Round 7: once saved, a party asked for from a document is picked there; an edit closes onto what it was opened from
   *  (the party's panel, its profile or the list); a new one closes onto the list, on top, unless "Save and add another" was pressed. */
  const after = (pid: string, again: boolean) => {
    const a = afterMasterSave({ pick, editing: !!existing, again })
    if (a === 'pick') { setPicked(pick!, pid); closeDrawer() } else if (a === 'back') closeDrawer(); else if (a === 'again') next(); else done(type, pid)
  }
  /** "Save and add another" (round 7; before it, every Save from Masters, UAT 8 Dec): the form stays open and blank for the next one. */
  const next = () => {
    setF(x => ({ name: '', contact: '', phone: '', email: '', city: x.city, trn: '', creditDays: x.creditDays, stage: x.stage, ...(x.country ? { country: x.country } : {}),
      // round 3: the next one starts as a company on the same country, state, calling code, VAT status and currency
      ...(server ? { partyType: 'company' as const, phoneCode: x.phoneCode, state: x.state, vatStatus: defaultVatStatus({ country: x.country, partyType: 'company' }), vatTreatment: vatTreatmentFor(defaultVatStatus({ country: x.country, partyType: 'company' }), type), ...(x.currency ? { currency: x.currency } : {}) } : {}) }))
    setTried(false); statusTouched.current = false
    setOb(o => ({ ...o, amount: 0, ref: '' }))
    setTimeout(() => (document.querySelector('[data-testid="party-name"]') as HTMLInputElement | null)?.focus(), 0)
  }
  // a customer or supplier already on file under the same name: said beside the name, and it goes once the name differs
  const twin = f.name.trim() ? idx.data[type].find(x => x.id !== existing?.id && x.name.trim().toLowerCase() === f.name.trim().toLowerCase()) : undefined
  const twinNote = twin && <p className="small warn-text" data-testid="party-twin">There is already a {label} called {twin.name} ({twin.code}). Save only if this is a different company.</p>
  // ---- round 3 (13 Dec), server build: the pieces the "+ New" popup and the tabbed form share ----
  const vs: VatStatus = vatStatusOf(f)
  const uae = (f.country ?? 'AE').toUpperCase() === 'AE'
  const indivP = f.partyType === 'individual'
  const missing = server ? partyMissing(f, type) : []
  const needsTrn = vs === 'registered' || vs === 'designated_zone'
  const offered = currencyOptions(idx.data).map(c => c.code)
  const setCountry = (v: string) => setF(x => {
    const was = vatStatusOf(x)
    const st: VatStatus = v !== 'AE' ? 'outside' : was === 'outside' ? defaultVatStatus({ country: 'AE', partyType: x.partyType }) : was
    const fromUae = (x.country ?? 'AE') === 'AE'
    return { ...x, country: v, phoneCode: followCallingCode(x.phoneCode, x.country ?? 'AE', v), city: x.city && listValues(idx.data, 'city', v, '').some(c => c.code === x.city) ? x.city : '',
      state: v === 'AE' ? ((EMIRATES as readonly string[]).includes(x.state ?? '') ? x.state : '') : fromUae ? '' : x.state,
      vatStatus: st, vatTreatment: vatTreatmentFor(st, type), ...(existing ? {} : { currency: followCurrency(x.currency, x.country, v, offered) || undefined }) }
  })
  const setCity = (v: string) => setF(x => ({ ...x, city: v, ...((x.country ?? 'AE') === 'AE' && EMIRATE_OF_CITY[v] && (!x.state || x.state === EMIRATE_OF_CITY[x.city]) ? { state: EMIRATE_OF_CITY[v] } : {}) }))
  const setStatus = (v: VatStatus) => { statusTouched.current = true; setF(x => ({ ...x, vatStatus: v, vatTreatment: vatTreatmentFor(v, type), partyZone: v === 'designated_zone' ? 'designated_zone' : x.partyZone === 'designated_zone' ? '' : x.partyZone })) }
  const statusHint = vs === 'outside' ? (type === 'customers' ? 'Invoices to them are zero-rated (export). UAE tax fields are optional.' : 'Their bills are reverse charge. UAE tax fields are optional.')
    : vs === 'registered' ? 'TRN, address line 1 and emirate are required'
    : vs === 'designated_zone' ? 'TRN, free zone number, address line 1 and emirate are required'
    : indivP ? 'No TRN' : 'No TRN; the trade licence number is required'
  // why a field is required on this record: it follows the VAT status and company or individual (SME brief P6, 14 Dec); the rules stay as they are
  const reqNote = vs === 'outside' ? 'Outside the UAE: UAE tax fields are optional.'
    : vs === 'registered' ? 'VAT registered: TRN, address line 1 and emirate are required. If they are not VAT registered, choose that status and the trade licence number is asked for instead.'
    : vs === 'designated_zone' ? 'Designated zone: TRN, free zone number, address line 1 and emirate are required.'
    : indivP ? 'Not VAT registered, individual: no TRN or trade licence number is needed.' : 'Not VAT registered: the trade licence number is required instead of a TRN.'
  const fieldNote = (text: string, testid: string, tone: 'bad' | 'warn' = 'bad') => text ? <span className={cx('small', tone === 'bad' ? 'bad-text' : 'warn-text')} role="note" data-testid={testid}>{text}</span> : null
  const trnMsg = trnProblem(f.trn) && (tried || (f.trn ?? '').replace(/\s/g, '').length >= 15) ? trnProblem(f.trn) : vs === 'unregistered' && f.trn?.trim() ? 'Not registered for VAT: clear the TRN, or choose "UAE, VAT registered".' : ''
  const srvCountry = <Field key="country" label="Country" required><ListSelect list="country" blank={false} value={f.country ?? 'AE'} onChange={setCountry} testid="party-country" /></Field>
  const srvCity = <Field key="city" label="City" required><ListSelect list="city" parent={f.country ?? 'AE'} value={f.city} onChange={setCity} testid="party-city" /></Field>
  const srvState = uae
    ? <Field key="state" label="Emirate" required={needsTrn}><select value={f.state ?? ''} onChange={e => setF(x => ({ ...x, state: e.target.value }))} data-testid="party-state"><option value="">Choose</option>{EMIRATES.map(e => <option key={e} value={e}>{e}</option>)}{f.state && !(EMIRATES as readonly string[]).includes(f.state) && <option value={f.state}>{f.state}</option>}</select></Field>
    : <Field key="state" label="State / province"><input value={f.state ?? ''} onChange={e => setF(x => ({ ...x, state: e.target.value }))} data-testid="party-state" /></Field>
  const srvAddr1 = <Field key="address" label="Address line 1" wide required={vs !== 'unregistered'}><input value={f.address ?? ''} onChange={e => setF(x => ({ ...x, address: e.target.value }))} placeholder="Building, street" data-testid="party-address" /></Field>
  const srvStatus = <Field key="vatStatus" label="VAT status" required hint={statusHint}><select value={vs} disabled={!uae} title={uae ? undefined : 'A party in another country is outside the UAE for VAT'} onChange={e => setStatus(e.target.value as VatStatus)} data-testid="party-vat-status">
    {VAT_STATUSES.filter(([k]) => uae ? k !== 'outside' || vs === 'outside' : k === 'outside').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
  const srvTrn = (needsTrn || !!f.trn?.trim()) && vs !== 'outside' && <Field key="trn" label="TRN" required={needsTrn} hint="15 digits, starting with 1"><input value={f.trn} inputMode="numeric" data-check="off" maxLength={TRN_MAX} onChange={s('trn')} className={dupes.trn || trnMsg ? 'input-bad' : undefined} data-testid="party-trn" />{fieldNote(trnMsg, 'party-trn-check')}</Field>
  const srvForeignTax = vs === 'outside' && <Field key="foreignTaxNo" label={foreignTaxLabel(f.country)} helpId="foreign-tax-number" hint="Their tax number in their own country; optional"><input value={f.foreignTaxNo ?? ''} onChange={e => setF(x => ({ ...x, foreignTaxNo: e.target.value }))} data-testid="party-foreign-tax" /></Field>
  const licenceOnBasic = vs === 'unregistered' && !indivP
  const srvLicence = <Field key="tradeLicenceNo" label="Trade licence number" required={licenceOnBasic}><input value={f.tradeLicenceNo ?? ''} onChange={e => setF(x => ({ ...x, tradeLicenceNo: e.target.value }))} data-testid="party-trade-licence" /></Field>
  const srvFreeZone = <Field key="freeZoneNo" label="Free Zone Number" required={vs === 'designated_zone'}><input value={f.freeZoneNo ?? ''} onChange={e => setF(x => ({ ...x, freeZoneNo: e.target.value }))} data-testid="party-free-zone-no" /></Field>
  const srvPhoneCode = <Field key="phoneCode" label="Calling code" hint="Filled from the country; change it for a number from elsewhere"><input value={f.phoneCode ?? ''} onChange={e => setF(x => ({ ...x, phoneCode: e.target.value.replace(/[^+\d]/g, '').slice(0, 5) }))} placeholder="+971" data-testid="party-phone-code" /></Field>
  const srvPhone = <Field key="phone" label="Phone" required><input value={f.phone} inputMode="tel" onChange={s('phone')} data-testid="party-phone" />{fieldNote(existing && f.phone === existing.phone ? phoneWarning(f.phone, f.phoneCode) : '', 'party-phone-check', 'warn')}</Field>
  const srvEmail = <Field key="email" label="Email"><input type="email" value={f.email} onChange={s('email')} className={emailProblem(f.email) && tried ? 'input-bad' : undefined} data-testid="party-email" />{tried && fieldNote(emailProblem(f.email), 'party-email-check')}</Field>
  const [more, setMore] = useState(!!pick)
  // round 7: a new customer or supplier from the list closes on Save; this keeps the form open for the next one
  const againBtn = offersAddAnother({ pick, editing: !!existing }) && <Btn onClick={() => save(true)} disabled={!!dupes.trn} data-testid="party-save-again">Save and add another</Btn>
  const createBtn = <Btn variant="primary" onClick={() => save()} disabled={!!dupes.trn} title={dupes.trn ? `TRN already on ${dupes.trn.code}` : undefined} data-testid="party-save">{existing ? 'Save changes' : 'Save'}</Btn>
  if (pick && !existing && !more) return (
    <Drawer quick title={`New ${label}`} subtitle={`Fill in the required fields; the ${label} is picked on your document as soon as it is created.`} footer={<Actions><button className="link small" onClick={() => setMore(true)} data-testid="quick-more">{tx('More details')}</button>{createBtn}</Actions>}>
      <div className="form-grid flat" data-testid="quick-party">
        <Field label="Company name" wide required={server}><input value={f.name} onChange={s('name')} data-testid="party-name" /></Field>
        {/* round 3 (13 Dec): the popup also takes the country (which fills the calling code), the VAT status and what it needs */}
        {server ? <>
          {srvPhoneCode}{srvPhone}{srvCountry}{srvCity}{srvStatus}{srvTrn}{srvForeignTax}
          {vs !== 'unregistered' && <>{srvState}{srvAddr1}</>}
          {licenceOnBasic && srvLicence}{vs === 'designated_zone' && srvFreeZone}
          <Field label="Contact person"><input value={f.contact} onChange={s('contact')} /></Field>
          {srvEmail}
          <Field label="Credit terms (days)"><input type="number" min={0} value={f.creditDays} onChange={s('creditDays')} /></Field>
          {type === 'customers' && <Field label="Credit limit (AED, 0 = none)"><input type="number" min={0} step={1000} value={f.creditLimit ?? 0} onChange={s('creditLimit')} data-testid="party-credit-limit" /></Field>}
        </> : <>
        <Field label="Phone" required={server}><input value={f.phone} onChange={s('phone')} data-testid="party-phone" /></Field>
        {server ? <Field label="City / emirate" required><ListSelect list="city" parent={f.country ?? 'AE'} value={f.city} onChange={v => setF(x => ({ ...x, city: v }))} testid="party-city" /></Field>
          : <Field label="City / emirate"><input value={f.city} onChange={s('city')} /></Field>}
        <Field label="Contact person"><input value={f.contact} onChange={s('contact')} /></Field>
        <Field label="Email"><input type="email" value={f.email} onChange={s('email')} data-testid="party-email" /></Field>
        <Field label="TRN (VAT number)"><input value={f.trn} maxLength={TRN_MAX} onChange={s('trn')} className={dupes.trn ? 'input-bad' : undefined} data-testid="party-trn" /></Field>
        <Field label="Credit terms (days)"><input type="number" min={0} value={f.creditDays} onChange={s('creditDays')} /></Field>
        {type === 'customers' && <Field label="Credit limit (AED, 0 = none)"><input type="number" min={0} step={1000} value={f.creditLimit ?? 0} onChange={s('creditLimit')} data-testid="party-credit-limit" /></Field>}
        </>}
      </div>
      {twinNote}
      {dupeNote}
      <p className="small muted quick-note" data-testid="quick-hint">Fields marked * are required. Address, currency, price list{type === 'customers' ? ', salesman' : ''}, opening balance and the rest are under More details, or later in Masters › {type === 'customers' ? 'Customers' : 'Suppliers'}.</p>
    </Drawer>
  )
  const openingBlock = <>
      {!hasOpening && can('finance', 'post') && <>
        <h3 className="form-sub">Opening balance</h3>
        <p className="small muted">{type === 'customers' ? 'What this customer owed you on your go-live date (a debit balance).' : 'What you owed this supplier on your go-live date (a credit balance).'} It is posted as an open {type === 'customers' ? 'invoice they can pay against' : 'bill you can pay'}, against Opening Balance Equity. Leave blank if none. Several old invoices can be entered one by one in Finance › Opening Balances.</p>
        <div className="form-grid">
          <Field label={type === 'customers' ? 'Amount receivable (AED, Dr)' : 'Amount payable (AED, Cr)'}><input type="number" min={0} step={0.01} value={ob.amount || ''} onChange={e => setOb({ ...ob, amount: Number(e.target.value) })} data-testid="party-ob-amount" /></Field>
          <Field label="As on (go-live date)"><input type="date" value={ob.date} onChange={e => setOb({ ...ob, date: e.target.value })} data-testid="party-ob-date" /></Field>
          {server && myBranches.length > 1 && <Field label="Branch"><MasterSelect kind="branch" value={obBranch} onChange={setObBranch} testid="party-ob-branch">{myBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></Field>}
          <Field label="Reference" hint="Old invoice or ledger reference"><input value={ob.ref} onChange={e => setOb({ ...ob, ref: e.target.value })} placeholder="e.g. OLD-1042" /></Field>
          <Field label="Due in (days)"><input type="number" min={0} value={ob.dueDays} onChange={e => setOb({ ...ob, dueDays: Number(e.target.value) })} /></Field>
        </div>
      </>}
      {hasOpening && <p className="small muted">Opening balance already posted for this {label}. See Finance › Opening Balances.</p>}
  </>

  // BRD BR-02 to BR-06, BR-10: the customer form, in the client's order: Customer information, Address, Finance, E-Invoice / Tax Fields.
  // Cost centre, lead stage, bank details and the supplier link are left off it; what is stored in them is kept.
  const indiv = f.partyType === 'individual'
  // round 3 (13 Dec): on the server build an individual's name carries the title, so documents print "Mr Ahmed Ali"
  const fullName = (y: Partial<Party>) => [server ? y.title ?? '' : '', y.firstName ?? '', y.lastName ?? ''].map(t => t.trim()).filter(Boolean).join(' ')
  const setName = (k: 'firstName' | 'lastName', v: string) => setF(x => { const y = { ...x, [k]: v }; return { ...y, name: fullName(y) } })
  const txt = (k: 'legalName' | 'tin' | 'peppolId' | 'freeZoneNo' | 'dlnIssuer' | 'dln' | 'dinIssuer' | 'din' | 'agencyId' | 'legalAgencyId' | 'tradeLicenceNo' | 'agencyName', label: string, testid: string, hint?: string) =>
    <Field key={k} label={label} hint={hint} required={k === 'freeZoneNo' && f.partyZone === 'designated_zone'}><input value={f[k] ?? ''} onChange={e => setF(x => ({ ...x, [k]: e.target.value }))} data-testid={testid} /></Field>
  const customerBody = <div data-testid="cust-form">
    <h3 className="form-sub" data-testid="cust-sec-info">Customer information</h3>
    <div className="form-grid">
      <Field label="Customer is" wide><div className="seg" role="group" aria-label="Company or individual" data-testid="party-type">
        {(['company', 'individual'] as const).map(t => <button key={t} type="button" className={(f.partyType ?? 'company') === t ? 'on' : ''} onClick={() => setF(x => {
          if (t === 'individual' && !x.firstName && !x.lastName && x.name.trim()) { const [first, ...rest] = x.name.trim().split(/\s+/); return { ...x, partyType: t, firstName: first, lastName: rest.join(' ') } }
          return { ...x, partyType: t }
        })} data-testid={`party-type-${t}`}>{t === 'company' ? 'Company' : 'Individual'}</button>)}</div></Field>
      {indiv ? <>
        <Field label="First name" required={server}><input value={f.firstName ?? ''} onChange={e => setName('firstName', e.target.value)} data-testid="party-first-name" /></Field>
        <Field label="Last name"><input value={f.lastName ?? ''} onChange={e => setName('lastName', e.target.value)} data-testid="party-last-name" /></Field>
      </> : <>
        <Field label="Company name" wide required={server}><input value={f.name} onChange={s('name')} data-testid="party-name" /></Field>
        {txt('legalName', 'Legal name', 'party-legal-name', 'As on the trade licence, if different')}
      </>}
      <Field label="Contact person"><input value={f.contact} onChange={s('contact')} /></Field>
      <Field label="Calling code" hint="Follows the country; change it for a number from elsewhere"><input value={f.phoneCode ?? ''} onChange={e => setF(x => ({ ...x, phoneCode: e.target.value.replace(/[^+\d]/g, '').slice(0, 5) }))} placeholder="+971" data-testid="party-phone-code" /></Field>
      <Field label="Phone" required={server}><input value={f.phone} onChange={s('phone')} data-testid="party-phone" /></Field>
      <Field label="Email"><input type="email" value={f.email} onChange={s('email')} data-testid="party-email" /></Field>
      {server ? <Field label="Customer type" hint="A business classification, such as Trade or Project"><ListSelect list="customer_type" value={f.customerType ?? ''} onChange={v => setF(x => ({ ...x, customerType: v || undefined }))} testid="party-customerType" /></Field>
        : <Field label="Customer type"><input value={f.customerType ?? ''} onChange={e => setF(x => ({ ...x, customerType: e.target.value.trim() ? e.target.value : undefined }))} data-testid="party-customerType" /></Field>}
      {([['category', 'Business type', 'Choose or type, e.g. Contractor'], ['slab', 'Customer slab', 'e.g. A']] as const).map(([k, label, ph]) => {
        const opts = [...new Set([...(k === 'category' ? BUSINESS_TYPES : []), ...idx.data.customers.map(c => c[k]).filter(Boolean)])] as string[]
        return <Field key={k} label={label}><input list={`party-${k}-list`} value={f[k] ?? ''} placeholder={ph} onChange={e => setF(x => ({ ...x, [k]: e.target.value.trim() ? e.target.value : undefined }))} data-testid={`party-${k}`} /><datalist id={`party-${k}-list`}>{opts.map(o => <option key={o} value={o} />)}</datalist></Field>
      })}
      {(idx.data.commissionPlans ?? []).length > 0 && <Field label="Salesperson"><select value={f.salesRep ?? ''} onChange={e => setF(x => ({ ...x, salesRep: e.target.value || undefined }))} data-testid="party-sales-rep"><option value="">None</option>{(idx.data.commissionPlans ?? []).map(p => <option key={p.empId} value={p.empId}>{idx.data.employees.find(e => e.id === p.empId)?.name}</option>)}</select></Field>}
      <Field label="Salesman" hint="Tagged on their orders and invoices"><MasterSelect kind="salesman" noOpen value={f.salesmanId ?? ''} onChange={v => setF(x => ({ ...x, salesmanId: v || undefined }))} testid="party-salesman"><option value="">From the salesperson, or none</option>{salesmenOf(idx.data).filter(m => m.active || m.id === f.salesmanId).map(m => <option key={m.id} value={m.id}>{m.name}{m.area ? ` · ${m.area}` : ''}</option>)}</MasterSelect></Field>
      {server && (idx.data.lists?.defs ?? []).filter(l => l.custom && l.active && l.appliesTo.includes('customer')).map(l =>
        <Field key={l.list} label={l.label} helpId={`list:${l.list}`} help={listHelp(l.label)}><ListSelect list={l.list} value={f.fields?.[l.list] ?? ''} onChange={v => setF(x => ({ ...x, fields: { ...(x.fields ?? {}), [l.list]: v } }))} testid={`party-f-${l.list}`} /></Field>)}
    </div>
    {twinNote}
    {dupeNote}
    <h3 className="form-sub" data-testid="cust-sec-address">Address</h3>
    <div className="form-grid">
      {server ? <Field label="Country"><ListSelect list="country" blank={false} value={f.country ?? 'AE'} onChange={v => setF(x => ({ ...x, country: v, phoneCode: followCallingCode(x.phoneCode, x.country ?? 'AE', v), city: x.city && listValues(idx.data, 'city', v, '').some(c => c.code === x.city) ? x.city : '' }))} testid="party-country" /></Field>
        : <Field label="Country"><select value={f.country ?? 'AE'} onChange={e => { const v = e.target.value; setF(x => ({ ...x, country: v, phoneCode: followCallingCode(x.phoneCode, x.country ?? 'AE', v) })) }} data-testid="party-country">{f.country && !ORIGINS.some(o => o[0] === f.country) && <option value={f.country}>{f.country}</option>}{ORIGINS.map(([c, n]) => <option key={c} value={c}>{n} ({c})</option>)}</select></Field>}
      {server ? <Field label="City / emirate" required><ListSelect list="city" parent={f.country ?? 'AE'} value={f.city} onChange={v => setF(x => ({ ...x, city: v }))} testid="party-city" /></Field>
        : <Field label="City / emirate"><input value={f.city} onChange={s('city')} /></Field>}
      <Field label="Area"><input list="party-area-list" value={f.area ?? ''} placeholder="e.g. Al Quoz" onChange={e => setF(x => ({ ...x, area: e.target.value.trim() ? e.target.value : undefined }))} data-testid="party-area" /><datalist id="party-area-list">{[...new Set(idx.data.customers.map(c => c.area).filter(Boolean))].map(o => <option key={o} value={o} />)}</datalist></Field>
      <Field label="Address line 1" wide><input value={f.address ?? ''} onChange={e => setF(x => ({ ...x, address: e.target.value }))} placeholder="Building, street" data-testid="party-address" /></Field>
      <Field label="Address line 2" wide><input value={f.address2 ?? ''} onChange={e => setF(x => ({ ...x, address2: e.target.value }))} placeholder="Office, floor" data-testid="party-address2" /></Field>
      <Field label="Emirate / state"><input value={f.state ?? ''} onChange={e => setF(x => ({ ...x, state: e.target.value }))} placeholder="e.g. Dubai" data-testid="party-state" /></Field>
      <Field label="PO Box"><input value={f.poBox ?? ''} onChange={e => setF(x => ({ ...x, poBox: e.target.value }))} data-testid="party-pobox" /></Field>
      <Field label="Postal code"><input value={f.postalCode ?? ''} onChange={e => setF(x => ({ ...x, postalCode: e.target.value }))} /></Field>
    </div>
    <h3 className="form-sub" data-testid="cust-sec-finance">Finance</h3>
    <div className="form-grid">
      <Field label="Credit terms (days)"><input type="number" min={0} value={f.creditDays} onChange={s('creditDays')} /></Field>
      <Field label="Credit limit (AED, 0 = none)"><input type="number" min={0} step={1000} value={f.creditLimit ?? 0} onChange={s('creditLimit')} data-testid="party-credit-limit" /></Field>
      <Field label="Billing currency" hint="New invoices for this customer carry the day's rate"><CurrencySelect value={f.currency ?? ''} onChange={c => setF(x => ({ ...x, currency: c || undefined }))} base={{ value: '', label: 'AED' }} testid="party-currency" /></Field>
      <AllowedCurrencies value={f.allowedCurrencies} billing={f.currency || currencyCode()} onChange={v => setF(x => ({ ...x, allowedCurrencies: v }))} />
      <Field label="Price list"><span className="ms-pick"><select ref={plRef} value={f.priceListId ?? ''} onChange={e => {
        if (e.target.value === '__new__') { setNewPl({ typed: e.target.dataset.typed?.trim() }); return }
        s('priceListId')(e)
      }} disabled={!can('sales', 'create')} title={can('sales', 'create') ? undefined : 'Only sales staff can change a customer\'s price list.'} data-testid="party-price-list"><option value="">Standard selling</option>{can('sales', 'create') && <option value="__new__">+ New price list…</option>}{(idx.data.priceLists ?? []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></span>
        {newPl && <NewList typed={newPl.typed} onClose={() => { setNewPl(null); setTimeout(() => plRef.current?.focus(), 0) }} onCreated={id => setF(x => ({ ...x, priceListId: id }))} />}</Field>
      <Field label="Default discount %" hint="Filled on each new quotation, order and invoice line; still changeable on the line"><input type="number" min={0} max={99} step={0.5} inputMode="decimal" value={f.defaultDiscount ?? ''} placeholder="0" onChange={e => setF(x => ({ ...x, defaultDiscount: e.target.value === '' ? 0 : Math.min(99, Number(e.target.value)) }))} disabled={!can('sales', 'create')} title={can('sales', 'create') ? undefined : 'Only sales staff can change a customer\'s discount.'} data-testid="party-default-disc" /></Field>
    </div>
    {openingBlock}
    <h3 className="form-sub" data-testid="cust-sec-tax">E-Invoice / Tax Fields</h3>
    <div className="form-grid" data-testid="party-tax">
      <Field label="TRN"><input value={f.trn} maxLength={TRN_MAX} onChange={s('trn')} className={dupes.trn ? 'input-bad' : undefined} data-testid="party-trn" /></Field>
      {txt('tin', 'TIN', 'party-tin')}
      {txt('peppolId', 'Peppol ID', 'party-peppol-id')}
      <Field label="Type of party"><select value={f.partyZone ?? ''} onChange={e => setF(x => ({ ...x, partyZone: e.target.value as Party['partyZone'] }))} data-testid="party-zone">
        <option value="">Not set</option><option value="designated_zone">Designated Zone</option><option value="not_applicable">Not Applicable</option></select></Field>
      {txt('freeZoneNo', 'Free Zone Number', 'party-free-zone-no', f.partyZone === 'designated_zone' ? 'Needed for a Designated Zone party' : undefined)}
      {txt('dlnIssuer', 'Digital Location Number Issuer', 'party-dln-issuer')}
      {txt('dln', 'Digital Location Number', 'party-dln')}
      {txt('dinIssuer', 'Digital Identity Number Issuer', 'party-din-issuer')}
      {txt('din', 'Digital Identity Number', 'party-din')}
      {txt('agencyId', 'Agency ID', 'party-agency-id')}
      {txt('legalAgencyId', 'Legal Agency Identifier', 'party-legal-agency-id')}
      {txt('tradeLicenceNo', 'Trade License Number', 'party-trade-licence')}
      {txt('agencyName', 'Agency Name', 'party-agency-name')}
    </div>
  </div>
  // ---- round 3 (13 Dec, owner's approved list), server build: one layout for customers and suppliers. BRD v1.3 (BR-75):
  // one page in headed segments instead of tabs. The demo build keeps its own pages below.
  if (server) {
    const cust = type === 'customers'
    const Noun = cust ? 'Customer' : 'Supplier'
    // BRD v1.3 BR-75: one page with headed segments instead of tabs, in the client's order. A short jump bar at the top
    // skips to a segment and counts what is still missing in each once Save has been pressed.
    const segList: [PartyTab, string][] = [['basic', `${Noun} information`], ['tax', 'Tax / E-Invoice'], ['finance', 'Finance'], ['more', 'More']]
    const missOn = (k: PartyTab) => tried ? missing.filter(m => m.tab === k).length : 0
    const setPartyType = (t: 'company' | 'individual') => setF(x => {
      let y: typeof x = { ...x, partyType: t }
      if (t === 'individual' && !x.firstName && !x.lastName && x.name.trim()) { const [first, ...rest] = x.name.trim().split(/\s+/); y = { ...y, firstName: first, lastName: rest.join(' ') } }
      // a new party's VAT status follows the type until it is picked by hand: a company is registered, an individual is not
      if (!existing && !statusTouched.current && (x.country ?? 'AE') === 'AE') { const st = defaultVatStatus({ country: 'AE', partyType: t }); y = { ...y, vatStatus: st, vatTreatment: vatTreatmentFor(st, type) } }
      return y
    })
    const uaeOnly = (el: React.ReactNode) => uae ? el : <div className="party-uae-only" data-testid="party-uae-only">{el}</div>
    const oldGaps = existing && missing.length > 0 && <p className="small warn-text" role="note" data-testid="party-old-gaps">This {label} was saved before these fields were needed. Fill in {[...new Set(missing.map(m => m.label))].join(', ')} to save changes. Its invoices and bills still post.</p>
    const ccField = <Field label="Cost centre" hint={`Where this ${label}'s ${cust ? 'sales' : 'purchases'} are reported`}><ListSelect list="cost_centre" value={f.costCentre ?? ''} onChange={v => setF(x => ({ ...x, costCentre: v }))} testid="party-cc" /></Field>
    // BR-81: the licence expiry sits beside the licence number and warns from 30 days before it ends
    const expiryNote = licenceExpiryNote(f.tradeLicenceExpiry, today())
    const srvLicenceExpiry = !indivP && <Field key="tradeLicenceExpiry" label="Trade licence expiry" hint="Optional. A warning shows from 30 days before it ends"><input type="date" value={f.tradeLicenceExpiry ?? ''} onChange={e => setF(x => ({ ...x, tradeLicenceExpiry: e.target.value || undefined }))} data-testid="party-licence-expiry" />{fieldNote(expiryNote, 'party-licence-expiry-note', licenceExpiryState(f.tradeLicenceExpiry, today()).state === 'expired' ? 'bad' : 'warn')}</Field>
    // BR-80: the CT registration number beside the TRN
    const srvCt = <Field key="ctNo" label="CT registration number" hint="Corporate Tax; optional"><input value={f.ctNo ?? ''} maxLength={CT_MAX} onChange={e => setF(x => ({ ...x, ctNo: e.target.value }))} data-testid="party-ct-no" /></Field>
    return (
      <Drawer full={!pick} quick={!!pick} big={!!pick} cancel={!pick} title={existing ? `Edit ${existing.name}` : `New ${label}`} subtitle={pick && !existing ? `Fields marked * are required; the ${label} is picked on your document as soon as it is saved.` : undefined} footer={<Actions>{pick && !existing && <button className="link small" onClick={() => setMore(false)} data-testid="quick-less">{tx('Required fields only')}</button>}{againBtn}{createBtn}</Actions>}>
        <div className={cust ? 'party-one-page' : 'supp-form party-one-page'} data-testid={cust ? 'cust-form' : 'supp-form'}>
        <FormJump segs={segList.map(([k, l]) => [k, l, missOn(k) ? tf('{n} missing', { n: missOn(k) }) : undefined])} testidPrefix="party-jump" />
        {existing && <KeptChange kind={cust ? 'customer' : 'supplier'} id={existing.id} fill={r => setF(x => keptParty(x, r))} />}
        <FormSeg id="basic" title={`${Noun} information`} testid="party-seg-basic">
          {oldGaps}
          <p className="small muted party-req-note" role="note" data-testid="party-req-note">{tx('Fields marked * are required. Which ones depends on the VAT status in Tax / E-Invoice.')} {tx(reqNote)}</p>
          <div className="form-grid" data-testid="cust-sec-info">
            <Field label={cust ? 'Customer is' : 'Supplier is'} wide><div className="seg" role="group" aria-label="Company or individual" data-testid="party-type">
              {(['company', 'individual'] as const).map(t => <button key={t} type="button" className={(f.partyType ?? 'company') === t ? 'on' : ''} onClick={() => setPartyType(t)} data-testid={`party-type-${t}`}>{t === 'company' ? 'Company' : 'Individual'}</button>)}</div></Field>
            {indivP ? <>
              <Field label="Title" helpId="party-title" required><ListSelect list="title" noun="title" blank="Choose" value={f.title ?? ''} onChange={v => setF(x => { const y = { ...x, title: v || undefined }; return { ...y, name: fullName(y) } })} testid="party-title" /></Field>
              <Field label="First name" required><input value={f.firstName ?? ''} onChange={e => setName('firstName', e.target.value)} data-testid="party-first-name" /></Field>
              <Field label="Last name"><input value={f.lastName ?? ''} onChange={e => setName('lastName', e.target.value)} data-testid="party-last-name" /></Field>
            </> : <>
              {/* BR-73: a company shows and prints as M/s; the name itself is kept without it */}
              <Field label="Company name" wide required hint="Shown and printed as M/s followed by the name"><span className="party-ms"><span className="party-ms-prefix" aria-hidden="true" data-testid="party-ms">{MS_PREFIX}</span><input value={f.name} onChange={s('name')} aria-label="Company name (printed after M/s)" data-testid="party-name" /></span></Field>
              {txt('legalName', 'Legal name', 'party-legal-name', 'As on the trade licence; leave blank when it is the same')}
            </>}
            <Field label="Contact title"><ListSelect list="title" noun="title" value={f.contactTitle ?? ''} onChange={v => setF(x => ({ ...x, contactTitle: v || undefined }))} testid="party-contact-title" /></Field>
            <Field label="Contact person"><input value={f.contact} onChange={s('contact')} data-testid="party-contact" /></Field>
            {srvPhoneCode}{srvPhone}{srvEmail}
          </div>
          {twinNote}
          {dupeNote}
          {/* BR-78: the whole address right under the name and contact, not a section of its own */}
          <h4 className="form-sub party-addr-head" data-testid="cust-sec-address">{tx('Address')}</h4>
          <div className="form-grid" data-testid="party-address-block">
            {srvCountry}{srvState}{srvCity}
            <Field label="Area"><input list="party-area-list" value={f.area ?? ''} placeholder="e.g. Al Quoz" onChange={e => setF(x => ({ ...x, area: e.target.value.trim() ? e.target.value : undefined }))} data-testid="party-area" /><datalist id="party-area-list">{[...new Set(idx.data[type].map(c => c.area).filter(Boolean))].map(o => <option key={o} value={o} />)}</datalist></Field>
            {srvAddr1}
            <Field label="Address line 2" wide><input value={f.address2 ?? ''} onChange={e => setF(x => ({ ...x, address2: e.target.value }))} placeholder="Office, floor" data-testid="party-address2" /></Field>
            <Field label="PO Box"><input value={f.poBox ?? ''} onChange={e => setF(x => ({ ...x, poBox: e.target.value }))} data-testid="party-pobox" /></Field>
            <Field label="Postal code"><input value={f.postalCode ?? ''} onChange={e => setF(x => ({ ...x, postalCode: e.target.value }))} data-testid="party-postal" /></Field>
          </div>
        </FormSeg>
        {/* BR-76 and BR-77: every tax identifier once, together here. "Type of party" is no longer asked: it follows the VAT status */}
        <FormSeg id="tax" title="Tax / E-Invoice" testid="party-seg-tax">
          <div className="form-grid" data-testid="party-vat">{srvStatus}{srvTrn}{srvCt}{srvForeignTax}{vs === 'designated_zone' && srvFreeZone}</div>
          {!uae && <p className="small muted" data-testid="party-uae-only-note">{tx('Outside the UAE: the UAE tax fields below are optional.')}</p>}
          <div className="form-grid" data-testid="party-tax">
            {!indivP && srvLicence}
            {srvLicenceExpiry}
            {indivP && <Field label="Emirates ID or passport" hint="For an individual; optional"><input value={f.idNo ?? ''} onChange={e => setF(x => ({ ...x, idNo: e.target.value }))} data-testid="party-id-no" /></Field>}
            {uaeOnly(txt('tin', 'TIN', 'party-tin'))}
            {uaeOnly(txt('peppolId', 'Peppol ID', 'party-peppol-id'))}
            {vs !== 'designated_zone' && uaeOnly(srvFreeZone)}
            {uaeOnly(txt('dlnIssuer', 'Digital Location Number Issuer', 'party-dln-issuer'))}
            {uaeOnly(txt('dln', 'Digital Location Number', 'party-dln'))}
            {uaeOnly(txt('dinIssuer', 'Digital Identity Number Issuer', 'party-din-issuer'))}
            {uaeOnly(txt('din', 'Digital Identity Number', 'party-din'))}
            {uaeOnly(txt('agencyId', 'Agency ID', 'party-agency-id'))}
            {uaeOnly(txt('legalAgencyId', 'Legal Agency Identifier', 'party-legal-agency-id'))}
            {uaeOnly(txt('agencyName', 'Agency Name', 'party-agency-name'))}
          </div>
        </FormSeg>
        <FormSeg id="finance" title="Finance" testid="party-seg-finance">
          <div className="form-grid" data-testid="cust-sec-finance">
            <Field label="Credit terms (days)"><input type="number" min={0} value={f.creditDays} onChange={s('creditDays')} data-testid="party-credit-days" /></Field>
            {cust && <Field label="Credit limit (AED, 0 = none)"><input type="number" min={0} step={1000} value={f.creditLimit ?? 0} onChange={s('creditLimit')} data-testid="party-credit-limit" /></Field>}
            <Field label="Billing currency" hint={cust ? "New invoices for this customer carry the day's rate" : "New bills for this supplier carry the day's rate"}><CurrencySelect value={f.currency ?? ''} onChange={c => setF(x => ({ ...x, currency: c || undefined }))} base={{ value: '', label: 'AED' }} testid="party-currency" /></Field>
            {cust && <AllowedCurrencies value={f.allowedCurrencies} billing={f.currency || currencyCode()} onChange={v => setF(x => ({ ...x, allowedCurrencies: v }))} />}
            {cust && <Field label="Price list"><span className="ms-pick"><select ref={plRef} value={f.priceListId ?? ''} onChange={e => {
              if (e.target.value === '__new__') { setNewPl({ typed: e.target.dataset.typed?.trim() }); return }
              s('priceListId')(e)
            }} disabled={!can('sales', 'create')} title={can('sales', 'create') ? undefined : 'Only sales staff can change a customer\'s price list.'} data-testid="party-price-list"><option value="">Standard selling</option>{can('sales', 'create') && <option value="__new__">+ New price list…</option>}{(idx.data.priceLists ?? []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></span>
              {newPl && <NewList typed={newPl.typed} onClose={() => { setNewPl(null); setTimeout(() => plRef.current?.focus(), 0) }} onCreated={id => setF(x => ({ ...x, priceListId: id }))} />}</Field>}
            {cust && <Field label="Customer group" hint="Its price list and discount are used where this customer has none of their own"><span className="ms-pick"><select ref={grpRef} value={f.customerGroupId ?? ''} onChange={e => {
              if (e.target.value === '__new__') { setNewGrp({ typed: e.target.dataset.typed?.trim() }); return }
              setF(x => ({ ...x, customerGroupId: e.target.value || undefined }))
            }} disabled={!can('sales', 'create')} title={can('sales', 'create') ? undefined : tx('Only sales staff can change a customer\'s group.')} data-testid="party-group"><option value="">{tx('No group')}</option>{can('sales', 'create') && <option value="__new__">{tx('+ New customer group…')}</option>}{(idx.data.customerGroups ?? []).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></span>
              {newGrp && <CustomerGroupForm typed={newGrp.typed} exclude={existing?.id} onClose={() => { setNewGrp(null); setTimeout(() => grpRef.current?.focus(), 0) }} onSaved={id => { setNewGrp(null); setF(x => ({ ...x, customerGroupId: id })) }} />}</Field>}
            {cust && <Field label="Default discount %" hint="Filled on each new quotation, order and invoice line; still changeable on the line"><input type="number" min={0} max={99} step={0.5} inputMode="decimal" value={f.defaultDiscount ?? ''} placeholder="0" onChange={e => setF(x => ({ ...x, defaultDiscount: e.target.value === '' ? 0 : Math.min(99, Number(e.target.value)) }))} disabled={!can('sales', 'create')} title={can('sales', 'create') ? undefined : 'Only sales staff can change a customer\'s discount.'} data-testid="party-default-disc" /></Field>}
          </div>
          <h4 className="form-sub">{tx('Bank details')}</h4>
          <p className="small muted">{cust ? 'Their bank: used for refunds.' : 'Where you pay them: printed on payment vouchers and used for bank transfers.'}</p>
          <div className="form-grid" data-testid="party-bank">
            <Field label="Bank name"><input value={f.bankName ?? ''} onChange={e => setF(x => ({ ...x, bankName: e.target.value }))} placeholder="e.g. Emirates NBD" data-testid="party-bank-name" /></Field>
            <Field label="Account name"><input value={f.bankAccountName ?? ''} onChange={e => setF(x => ({ ...x, bankAccountName: e.target.value }))} data-testid="party-bank-acname" /></Field>
            <Field label="Account number"><input value={f.bankAccountNo ?? ''} onChange={e => setF(x => ({ ...x, bankAccountNo: e.target.value }))} data-testid="party-bank-acno" /></Field>
            <Field label="IBAN" hint="AE followed by 21 digits for a UAE account"><input value={f.iban ?? ''} onChange={e => setF(x => ({ ...x, iban: e.target.value.toUpperCase().replace(/\s+/g, '') }))} placeholder="AE07 0331 2345 6789 0123 456" data-testid="party-iban" /></Field>
            <Field label="SWIFT / BIC"><input value={f.swift ?? ''} onChange={e => setF(x => ({ ...x, swift: e.target.value.toUpperCase().trim() }))} placeholder="e.g. EBILAEAD" data-testid="party-swift" /></Field>
          </div>
          {openingBlock}
        </FormSeg>
        <FormSeg id="more" title="More" hint="Reporting; optional" testid="party-seg-more">
          <div className="form-grid" data-testid="party-optional-head">
            {cust ? <>
              <Field label="Customer type" hint="A business classification, such as Trade or Project"><ListSelect list="customer_type" value={f.customerType ?? ''} onChange={v => setF(x => ({ ...x, customerType: v || undefined }))} testid="party-customerType" /></Field>
              {([['category', 'Business type', 'Choose or type, e.g. Contractor'], ['slab', 'Customer slab', 'e.g. A']] as const).map(([k, l, ph]) => {
                const opts = [...new Set([...(k === 'category' ? BUSINESS_TYPES : []), ...idx.data.customers.map(c => c[k]).filter(Boolean)])] as string[]
                return <Field key={k} label={l}><input list={`party-${k}-list`} value={f[k] ?? ''} placeholder={ph} onChange={e => setF(x => ({ ...x, [k]: e.target.value.trim() ? e.target.value : undefined }))} data-testid={`party-${k}`} /><datalist id={`party-${k}-list`}>{opts.map(o => <option key={o} value={o} />)}</datalist></Field>
              })}
              {(idx.data.commissionPlans ?? []).length > 0 && <Field label="Salesperson"><select value={f.salesRep ?? ''} onChange={e => setF(x => ({ ...x, salesRep: e.target.value || undefined }))} data-testid="party-sales-rep"><option value="">None</option>{(idx.data.commissionPlans ?? []).map(p => <option key={p.empId} value={p.empId}>{idx.data.employees.find(e => e.id === p.empId)?.name}</option>)}</select></Field>}
              <Field label="Salesman" hint="Tagged on their orders and invoices"><MasterSelect kind="salesman" noOpen value={f.salesmanId ?? ''} onChange={v => setF(x => ({ ...x, salesmanId: v || undefined }))} testid="party-salesman"><option value="">From the salesperson, or none</option>{salesmenOf(idx.data).filter(m => m.active || m.id === f.salesmanId).map(m => <option key={m.id} value={m.id}>{m.name}{m.area ? ` · ${m.area}` : ''}</option>)}</MasterSelect></Field>
            </> : ccField}
            {(idx.data.lists?.defs ?? []).filter(l => l.custom && l.active && l.appliesTo.includes(cust ? 'customer' : 'supplier')).map(l =>
              <Field key={l.list} label={l.label} helpId={`list:${l.list}`} help={listHelp(l.label)}><ListSelect list={l.list} value={f.fields?.[l.list] ?? ''} onChange={v => setF(x => ({ ...x, fields: { ...(x.fields ?? {}), [l.list]: v } }))} testid={`party-f-${l.list}`} /></Field>)}
          </div>
        </FormSeg>
        </div>
        {docsNew}
      </Drawer>
    )
  }
  if (type === 'customers') return (
    <Drawer full={!pick} quick={!!pick} big={!!pick} cancel={!pick} title={existing ? `Edit ${existing.name}` : `New ${label}`} subtitle={pick && !existing ? `Fields marked * are required; the ${label} is picked on your document as soon as it is saved.` : undefined} footer={<Actions>{pick && !existing && <button className="link small" onClick={() => setMore(false)} data-testid="quick-less">{tx('Required fields only')}</button>}{againBtn}{createBtn}</Actions>}>
      {customerBody}
      {docsNew}
    </Drawer>
  )
  return (
    <Drawer full={!pick} quick={!!pick} big={!!pick} cancel={!pick} title={existing ? `Edit ${existing.name}` : `New ${label}`} subtitle={pick && !existing ? `Fields marked * are required; the ${label} is picked on your document as soon as it is saved.` : undefined} footer={<Actions>{pick && !existing && <button className="link small" onClick={() => setMore(false)} data-testid="quick-less">{tx('Required fields only')}</button>}{againBtn}{createBtn}</Actions>}>
      <div className="form-grid">
        <Field label="Company name" wide required={server}><input value={f.name} onChange={s('name')} data-testid="party-name" /></Field>
        <Field label="Contact person"><input value={f.contact} onChange={s('contact')} /></Field>
        <Field label="Phone" required={server}><input value={f.phone} onChange={s('phone')} data-testid="party-phone" /></Field>
        <Field label="Email"><input type="email" value={f.email} onChange={s('email')} data-testid="party-email" /></Field>
        {/* the country sits beside the city it decides, outside More details (usability audit UX-014) */}
        {server ? <Field label="Country"><ListSelect list="country" blank={false} value={f.country ?? 'AE'} onChange={v => setF(x => ({ ...x, country: v, city: x.city && listValues(idx.data, 'city', v, '').some(c => c.code === x.city) ? x.city : '' }))} testid="party-country" /></Field>
          : <Field label="Country"><select value={f.country ?? 'AE'} onChange={e => setF(x => ({ ...x, country: e.target.value }))} data-testid="party-country">{f.country && !ORIGINS.some(o => o[0] === f.country) && <option value={f.country}>{f.country}</option>}{ORIGINS.map(([c, n]) => <option key={c} value={c}>{n} ({c})</option>)}</select></Field>}
        {server ? <Field label="City / emirate" required><ListSelect list="city" parent={f.country ?? 'AE'} value={f.city} onChange={v => setF(x => ({ ...x, city: v }))} testid="party-city" /></Field>
          : <Field label="City / emirate"><input value={f.city} onChange={s('city')} /></Field>}
        <Field label="TRN (VAT number)"><input value={f.trn} maxLength={TRN_MAX} onChange={s('trn')} className={dupes.trn ? 'input-bad' : undefined} data-testid="party-trn" /></Field>
        <Field label="Credit terms (days)"><input type="number" min={0} value={f.creditDays} onChange={s('creditDays')} /></Field>
        <Field label="Billing currency" hint="New invoices or bills for this party carry the day's rate"><CurrencySelect value={f.currency ?? ''} onChange={c => setF(x => ({ ...x, currency: c || undefined }))} base={{ value: '', label: 'AED' }} testid="party-currency" /></Field>
      </div>
      {/* the main details first; optional sales and reporting tags in their own group (usability audit UX-014) */}
      {twinNote}
      {dupeNote}
      {/* optional details folded away on a new record, open when editing; a field named in an error opens it (usability audit UX-014) */}
      <details className="more-details" data-testid="party-more" open={!!existing || !!pick}>
      <summary data-testid="party-more-toggle">More details <span className="muted small">reporting, address, bank</span></summary>
      {server && <h3 className="form-sub" data-testid="party-optional-head">Reporting <span className="muted small">optional</span></h3>}
      <div className="form-grid">
        {server && <Field label="Cost centre" hint="Where this party's sales or purchases are reported"><ListSelect list="cost_centre" value={f.costCentre ?? ''} onChange={v => setF(x => ({ ...x, costCentre: v }))} testid="party-cc" /></Field>}
        {server && (idx.data.lists?.defs ?? []).filter(l => l.custom && l.active && l.appliesTo.includes('supplier')).map(l =>
          <Field key={l.list} label={l.label} helpId={`list:${l.list}`} help={listHelp(l.label)}><ListSelect list={l.list} value={f.fields?.[l.list] ?? ''} onChange={v => setF(x => ({ ...x, fields: { ...(x.fields ?? {}), [l.list]: v } }))} testid={`party-f-${l.list}`} /></Field>)}
      </div>
      <h3 className="form-sub">Address</h3>
      <div className="form-grid">
        <Field label="Address line 1" wide><input value={f.address ?? ''} onChange={e => setF(x => ({ ...x, address: e.target.value }))} placeholder="Building, street" data-testid="party-address" /></Field>
        <Field label="Address line 2" wide><input value={f.address2 ?? ''} onChange={e => setF(x => ({ ...x, address2: e.target.value }))} placeholder="Office, floor" data-testid="party-address2" /></Field>
        <Field label="Emirate / state"><input value={f.state ?? ''} onChange={e => setF(x => ({ ...x, state: e.target.value }))} placeholder="e.g. Dubai" data-testid="party-state" /></Field>
        <Field label="PO Box"><input value={f.poBox ?? ''} onChange={e => setF(x => ({ ...x, poBox: e.target.value }))} data-testid="party-pobox" /></Field>
        <Field label="Postal code"><input value={f.postalCode ?? ''} onChange={e => setF(x => ({ ...x, postalCode: e.target.value }))} /></Field>
      </div>
      <h3 className="form-sub">Bank details</h3>
      <p className="small muted">Where you pay them: printed on payment vouchers and used for bank transfers.</p>
      <div className="form-grid" data-testid="party-bank">
        <Field label="Bank name"><input value={f.bankName ?? ''} onChange={e => setF(x => ({ ...x, bankName: e.target.value }))} placeholder="e.g. Emirates NBD" data-testid="party-bank-name" /></Field>
        <Field label="Account name"><input value={f.bankAccountName ?? ''} onChange={e => setF(x => ({ ...x, bankAccountName: e.target.value }))} data-testid="party-bank-acname" /></Field>
        <Field label="Account number"><input value={f.bankAccountNo ?? ''} onChange={e => setF(x => ({ ...x, bankAccountNo: e.target.value }))} data-testid="party-bank-acno" /></Field>
        <Field label="IBAN" hint="AE followed by 21 digits for a UAE account"><input value={f.iban ?? ''} onChange={e => setF(x => ({ ...x, iban: e.target.value.toUpperCase().replace(/\s+/g, '') }))} placeholder="AE07 0331 2345 6789 0123 456" data-testid="party-iban" /></Field>
        <Field label="SWIFT / BIC"><input value={f.swift ?? ''} onChange={e => setF(x => ({ ...x, swift: e.target.value.toUpperCase().trim() }))} placeholder="e.g. EBILAEAD" data-testid="party-swift" /></Field>
      </div>
      </details>
      {openingBlock}
      {docsNew}
    </Drawer>
  )
}
/** On a customer: its people, deals and the activity timeline (Zoho-style account view). */
function CustomerCrm({ id }: { id: string }) {
  const [fix, setFix] = useState<ReturnType<typeof contacts>[number] | null>(null)
  const { idx, openDrawer, can } = useApp()
  const people = contacts(idx.data).filter(c => c.partyType === 'customer' && c.partyId === id)
  const deals = idx.data.deals.filter(x => x.customerId === id).sort((a, b) => b.created.localeCompare(a.created))
  return <>
    <SuggestionPanel about={{ kind: 'customer', id }} />
    <CustomerSummary about={{ kind: 'customer', id }} />
    <Section title={tf('Deals ({n})', { n: deals.length })}>
      {deals.length ? <table className="dt"><thead><tr><th>{tx('Deal')}</th><th>{tx('Stage')}</th><th>{tx('Owner')}</th><th>{tx('Expected close')}</th><th className="num">{tx('Value')}</th></tr></thead>
        <tbody>{deals.slice(0, 10).map(x => <tr key={x.id} className="clickable" onClick={() => openDrawer({ kind: 'deal', id: x.id })}><td className="link">{x.no} · {x.title}</td><td><StatusBadge status={stageLabel(idx.data, x.stage)} /></td><td>{x.owner}</td><td>{fmtDate(x.expectedClose)}</td><td className="num">{fmtAED(dealValue(x))}</td></tr>)}</tbody></table>
        : <p className="muted small">{tx('No deals yet.')}</p>}
    </Section>
    <Section title={tf('Contacts ({n})', { n: people.length })}>
      {people.length ? <ul className="plain">{people.map(c => <li key={c.id}><b>{c.name}</b>{c.role ? `, ${c.role}` : ''}{c.primary ? ' · main contact' : ''} · {c.phone || c.email}{c.lastContact ? ` · last contact ${fmtDate(c.lastContact)}` : ''}{can('crm', 'create') && <> <button type="button" className="btn btn-sm btn-edit" onClick={() => setFix(c)} data-testid={`cust-con-edit-${c.id}`}>Edit</button></>}</li>)}</ul> : <p className="muted small">{tx('No contacts yet. Add them under Masters › Contacts.')}</p>}
    </Section>
    <ActivityPanel kind="customer" id={id} />
    <CustomerTickets id={id} />
    <ConversationPanel about={{ kind: 'customer', id }} />
    {fix && <ContactEdit c={fix} onClose={() => setFix(null)} />}
  </>
}
export function PartyView({ type, id }: { type: 'customers' | 'suppliers'; id: string }) {
  const { idx, openDrawer, act, server, serverAct, can } = useApp()
  // an inactive one still opens: its documents, balance and history stay
  const p = (type === 'customers' ? idx.customers : idx.suppliers).get(id)
  if (!p) return <Drawer title="Not found"><p>This record no longer exists.</p></Drawer>
  const invs = type === 'customers' ? idx.data.invoices.filter(i => i.customerId === id).sort((a, b) => b.date.localeCompare(a.date)) : []
  const pos = type === 'suppliers' ? idx.data.pos.filter(x => x.supplierId === id).sort((a, b) => b.date.localeCompare(a.date)) : []
  const bal = invs.reduce((s, i) => s + invoiceBalance(i), 0)
  return (
    <Drawer wide del={{ type: type === 'customers' ? 'customer' : 'supplier', id: p.id }} title={<><span className="party-title-name" title={partyShownName(p)}>{partyShownName(p)}</span> {type === 'customers' && <StatusBadge status={customerStage(p, invs.length > 0 || idx.data.salesOrders.some(so => so.customerId === id))} />}</>} subtitle={`${p.code} · ${p.city}`}
      footer={<Actions><Btn variant="primary" onClick={() => openDrawer({ kind: 'party-edit', type, id })}>Edit details</Btn>
        <Btn onClick={() => openDrawer({ kind: 'profile', of: { type, id } })} data-testid="party-profile">Profile</Btn>
        <StatementButton side={type === 'customers' ? 'customer' : 'supplier'} id={p.id} />
        {type === 'customers' && !p.inactive && <Btn perm={['crm', 'create']} onClick={() => openDrawer({ kind: 'deal-new', preset: { customerId: id } })} data-testid="party-new-deal">New deal</Btn>}
        {type === 'customers' && !p.inactive && <Btn perm={['sales', 'create']} onClick={() => openDrawer({ kind: 'invoice-new', customerId: id })} data-testid="party-new-invoice">New invoice</Btn>}
        {type === 'customers' && bal > 0 && <Btn perm={['finance', 'post']} onClick={() => openDrawer({ kind: 'receipt-new', customerId: id })} data-testid="party-receive">Receive payment</Btn>}
        {type === 'suppliers' && !p.inactive && <Btn perm={['finance', 'create']} onClick={() => openDrawer({ kind: 'bill-new', supplierId: id })}>New bill</Btn>}
        {type === 'customers' && <MergeButton p={p} />}
        <ActiveToggle kind={type} id={p.id} name={p.name} inactive={p.inactive} merged={!!p.mergedInto} /></Actions>}>
      {server && <MasterApproval kind={type === 'customers' ? 'customer' : 'supplier'} id={p.id} />}
      <PartyStart type={type} id={p.id} name={p.name} inactive={p.inactive} />
      {type === 'customers' && <MergedNote p={p} />}
      {/* BRD v1.3 BR-81 and BR-82: the trade licence warning, then balance (Dr/Cr), open orders and advances */}
      <LicenceWarning expiry={p.tradeLicenceExpiry} />
      <PartyFinance side={type} id={p.id} />
      <KV items={[['Contact', p.contact], ['Phone', phoneShown(p.phone, p.phoneCode)], ['Email', p.email], ['TRN', p.trn || '—'], ['Credit terms', tf('{n} days', { n: p.creditDays })], ...(type === 'customers' && allowedCurrencies(p) ? [['Allowed currencies', <span key="ac" data-testid="party-allowed-view">{allowedCurrencies(p)!.join(', ')}</span>] as [string, React.ReactNode]] : []), ...(type === 'customers' ? [['Balance due', <b key="b">{fmtAED(bal)}</b>] as [string, React.ReactNode], ['Credit limit', p.creditLimit ? `${fmtAED(p.creditLimit)} · ${fmtAED(Math.max(0, p.creditLimit - customerExposure(idx.data, p.id)))} available` : 'No limit'] as [string, React.ReactNode], ...(server ? [['Customer group', customerGroupOf(idx.data, p.id)?.name ?? 'None'] as [string, React.ReactNode]] : []), ['Price list', `${customerPriceList(idx.data, p.id)?.list.name ?? 'Standard selling'}${customerPriceList(idx.data, p.id)?.group ? ` (${tx('from the group')})` : ''}`] as [string, React.ReactNode], ['Default discount', customerDiscount(idx.data, p.id) ? `${customerDiscount(idx.data, p.id)}%${p.defaultDiscount ? '' : ` (${tx('from the group')})`}` : 'None'] as [string, React.ReactNode], ...(p.salesRep ? [['Salesperson', idx.data.employees.find(e => e.id === p.salesRep)?.name ?? ''] as [string, React.ReactNode]] : []), ['Salesman', salesmenOf(idx.data).find(m => m.id === (p.salesmanId ?? salesmenOf(idx.data).find(x => x.empId === p.salesRep)?.id))?.name ?? 'None'] as [string, React.ReactNode]] : [])]} />
      {type === 'suppliers' && (p.bankName || p.bankAccountNo || p.iban) && <Section title="Bank details"><div data-testid="party-bank-view"><KV items={[['Bank', p.bankName || '—'], ['Account name', p.bankAccountName || '—'], ['Account number', p.bankAccountNo || '—'], ['IBAN', p.iban || '—'], ['SWIFT / BIC', p.swift || '—']]} /></div></Section>}
      {type === 'customers' ? <CustomerRatingSection id={p.id} /> : <SupplierRatingSection id={p.id} />}
      {/* BRD BR-05: a customer no longer offers "Also a supplier"; one already linked still shows its combined balance */}
      {(type === 'suppliers' || p.counterpartId) && <CounterpartSection type={type} id={p.id} />}
      {type === 'customers' && !SLIM_CUSTOMER && <Section title="Lead stage">
        <div className="seg" role="group" aria-label="Lead stage">{STAGES.map(s => <button key={s} className={p.stage === s ? 'on' : ''} onClick={() => server ? void serverAct(() => partyStageOnServer(id, s), `Stage set to ${s}.`) : act(d => updateParty(d, 'customers', id, { stage: s }), `Stage set to ${s}.`)}>{tStatus(s)}</button>)}</div>
      </Section>}
      {type === 'customers' && <Section title={tf('Invoices ({n})', { n: invs.length })}>
        {invs.length ? <table className="dt"><thead><tr><th>{tx('Invoice')}</th><th>{tx('Date')}</th><th>{tx('Due')}</th><th className="num">{tx('Total')}</th><th className="num">{tx('Balance')}</th></tr></thead>
          <tbody>{invs.slice(0, 15).map(i => <tr key={i.id} className="clickable" onClick={() => openDrawer({ kind: 'invoice', id: i.id })}><td className="link">{i.no}</td><td>{fmtDate(i.date)}</td><td>{fmtDate(i.dueDate)}</td><td className="num">{fmtAED(i.total)}</td><td className="num">{fmtAED(invoiceBalance(i))}</td></tr>)}</tbody></table>
          : <p className="muted">No invoices yet.</p>}
      </Section>}
      {type === 'customers' && <CustomerCrm id={p.id} />}
      {/* BR-103: the customer's own fixed prices, with + New in a popup */}
      {type === 'customers' && server && (can('sales', 'view') || can('finance', 'view')) && <Section title="Prices"><CustomerPrices customerId={p.id} /></Section>}
      {type === 'suppliers' && <Section title={tf('Purchase orders ({n})', { n: pos.length })}>
        <table className="dt"><thead><tr><th>{tx('PO')}</th><th>{tx('Date')}</th><th>{tx('Status')}</th></tr></thead>
          <tbody>{pos.slice(0, 15).map(x => <tr key={x.id} className="clickable" onClick={() => openDrawer({ kind: 'po', id: x.id })}><td className="link">{x.no}</td><td>{fmtDate(x.date)}</td><td><StatusBadge status={x.status} /></td></tr>)}</tbody></table>
      </Section>}
      <Attachments docType={type === 'customers' ? 'customer' : 'supplier'} docId={p.id} canAdd={can('crm', 'create') || can(type === 'customers' ? 'sales' : 'procurement', 'create')} />
      <CustomFieldsSection doctype={type === 'customers' ? 'customer' : 'supplier'} id={p.id} perm={['crm', 'create']} />
    </Drawer>
  )
}

export function WarehouseForm({ pick, typed }: { pick?: string; typed?: string }) {
  const { idx, act, closeDrawer, prefs, setPicked, server, serverAct, toast } = useApp()
  const done = useMasterDone()
  const [f, setF] = useState({ code: '', name: typed?.trim() ?? '', branchId: prefs.branch !== 'all' ? prefs.branch : idx.data.branches[0]?.id ?? '' })
  const saveOnServer = (again: boolean) => { const miss = missingFields([['Branch', f.branchId], ['Warehouse code', f.code], ['Warehouse name', f.name]]); if (miss.length) { toast('err', `Fill in the required fields: ${miss.join(', ')}.`); return } return saveWh(again) }
  const msg = (again: boolean) => `${tf('Warehouse {name} created.', { name: f.name })}${pick || !again ? '' : nextLine('warehouse')}`
  const saveWh = (again: boolean) => void serverAct(() => warehouseOnServer(f), msg(again)).then(r => { if (r) after(r.id, again) })
  /** Round 7: picked on the document that asked; else closed onto the list (the new one flashes), or blank again for the next one. */
  const after = (id: string, again: boolean) => {
    const a = afterMasterSave({ pick, again })
    if (a === 'pick') { setPicked(pick!, id); closeDrawer() } else if (a === 'again') setF(x => ({ code: '', name: '', branchId: x.branchId })); else done('locations', id)
  }
  const save = (again = false) => { if (server) return saveOnServer(again); let id = ''; if (act(d => { id = addWarehouse(d, f).id }, msg(again))) after(id, again) }
  return (
    <Drawer quick={!!pick} full={!pick} cancel={!pick} title="New warehouse" footer={<Actions>{offersAddAnother({ pick }) && <Btn perm={server ? ['branches', 'create'] : undefined} data-testid="wh-save-again" onClick={() => save(true)}>Save and add another</Btn>}<Btn variant="primary" perm={server ? ['branches', 'create'] : undefined} data-testid="wh-save" onClick={() => save()}>Create warehouse</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Branch" required={server}><MasterSelect kind="branch" newOnServer value={f.branchId} onChange={v => setF(x => ({ ...x, branchId: v }))} testid="wh-branch">{idx.data.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></Field>
        <Field label="Warehouse code" required={server}><input value={f.code} onChange={e => setF({ ...f, code: e.target.value })} placeholder="e.g. SHJ-IND" data-testid="wh-code" /></Field>
        <Field label="Warehouse name" wide required={server}><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Sharjah Industrial Area Store" data-testid="wh-name" /></Field>
      </div>
    </Drawer>
  )
}
/** Edit a branch or a warehouse. The code stays, and a warehouse stays in its branch: document numbers, stock and postings carry them. */
export function LocationEdit({ of, id }: { of: 'branch' | 'warehouse'; id: string }) {
  const { idx, busy, closeDrawer, serverAct, toast } = useApp()
  const br = of === 'branch' ? idx.data.branches.find(b => b.id === id) : undefined, wh = of === 'warehouse' ? idx.data.warehouses.find(w => w.id === id) : undefined
  const rec = br ?? wh
  const [f, setF] = useState({ name: rec?.name ?? '', city: br?.city ?? '' })
  if (!rec) return <Drawer title={br ? 'Edit branch' : 'Edit warehouse'}><p className="muted">{tx('This record was not found.')}</p></Drawer>
  const save = () => {
    const miss = missingFields(br ? [['Branch name', f.name], ['City / emirate', f.city]] : [['Warehouse name', f.name]])
    if (miss.length) { toast('err', `Fill in the required fields: ${miss.join(', ')}.`); return }
    void serverAct(() => br ? branchEditOnServer(id, f) : warehouseEditOnServer(id, f.name), tf('{name} saved.', { name: f.name.trim() })).then(r => { if (r) closeDrawer() })
  }
  const t = br ? 'br' : 'wh'
  return (
    <Drawer full cancel title={tf('Edit {name}', { name: rec.name })} footer={<Actions><Btn variant="primary" perm={['branches', 'create']} disabled={busy} data-testid={`${t}-edit-save`} onClick={save}>Save changes</Btn></Actions>}>
      <div className="form-grid">
        {wh && <Field label="Branch" hint="A warehouse stays in its branch, because its stock and postings are already there."><input value={idx.data.branches.find(b => b.id === wh.branchId)?.name ?? ''} disabled data-testid="wh-edit-branch" /></Field>}
        <Field label={br ? 'Branch code' : 'Warehouse code'} hint="The code does not change, because saved documents carry it."><input value={rec.code} disabled data-testid={`${t}-edit-code`} /></Field>
        <Field label={br ? 'Branch name' : 'Warehouse name'} required><input value={f.name} maxLength={120} onChange={e => setF({ ...f, name: e.target.value })} data-testid={`${t}-edit-name`} /></Field>
        {br && <Field label="City / emirate" required><input value={f.city} maxLength={80} onChange={e => setF({ ...f, city: e.target.value })} data-testid="br-edit-city" /></Field>}
      </div>
    </Drawer>
  )
}
export function BranchForm({ pick, typed }: { pick?: string; typed?: string } = {}) {
  const { act, closeDrawer, server, serverAct, toast, setPicked } = useApp()
  const done = useMasterDone()
  const [f, setF] = useState({ code: '', name: typed?.trim() ?? '', city: '' })
  const brMiss = () => { const miss = missingFields([['Branch code', f.code], ['Branch name', f.name], ['City / emirate', f.city]]); if (miss.length) toast('err', `Fill in the required fields: ${miss.join(', ')}.`); return miss.length > 0 }
  const msg = (again: boolean) => `${tf('Branch {name} created. Add a warehouse to start holding stock.', { name: f.name })}${pick || !again ? '' : nextLine('branch')}`
  /** Round 7: picked on the document that asked; else closed onto the list (the new one flashes), or blank again for the next one. */
  const after = (id: string, again: boolean) => {
    const a = afterMasterSave({ pick, again })
    if (a === 'pick') { setPicked(pick!, id); closeDrawer() } else if (a === 'again') setF({ code: '', name: '', city: '' }); else done('locations', id)
  }
  const save = (again = false) => { if (server) { if (brMiss()) return; void serverAct(() => branchOnServer(f), msg(again)).then(r => { if (r) after(r.id, again) }); return } let id = ''; if (act(d => { id = addBranch(d, f).id }, msg(again))) after(id, again) }
  return (
    <Drawer full={!pick} quick={!!pick} cancel={!pick} title="New branch" subtitle={pick ? 'Fill in the required fields; the branch is picked on your document as soon as it is created.' : undefined} footer={<Actions>{offersAddAnother({ pick }) && <Btn perm={server ? ['branches', 'create'] : undefined} data-testid="br-save-again" onClick={() => save(true)}>Save and add another</Btn>}<Btn variant="primary" perm={server ? ['branches', 'create'] : undefined} data-testid="br-save" onClick={() => save()}>Create branch</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Branch code" required={server}><input value={f.code} onChange={e => setF({ ...f, code: e.target.value })} placeholder="e.g. RAK" data-testid="br-code" /></Field>
        <Field label="Branch name" required={server}><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Ras Al Khaimah" data-testid="br-name" /></Field>
        <Field label="City / emirate" required={server}><input value={f.city} onChange={e => setF({ ...f, city: e.target.value })} data-testid="br-city" /></Field>
      </div>
    </Drawer>
  )
}
export function AccountForm({ pick, type, groupId, typed }: { pick?: string; type?: AccountType; groupId?: string; typed?: string }) {
  const { act, closeDrawer, setPicked, data, server, serverAct, toast, can } = useApp()
  const done = useMasterDone()
  const first = groupId ?? (type === 'Asset' ? 'g-current-assets' : type === 'Liability' ? 'g-current-liab' : type === 'Equity' ? 'g-capital' : type === 'Income' ? 'g-indirect-inc' : 'g-indirect-exp')
  const [f, setF] = useState({ name: typed?.trim() ?? '', groupId: first })
  const opts = groupOptions(data, type)
  const g = groupById(data, f.groupId)
  // the ledger code comes from the group (and sub-group) chosen: nobody types it in
  const sug = suggestLedgerCode(data, f.groupId)
  const msg = (code: string, again: boolean) => `${tf('Account {code} created: {name}.', { code, name: f.name.trim() })}${pick || !again ? '' : nextLine('account')}`
  /** again: "Save and add another" (round 7); Save itself closes onto the chart (or the group it was opened from), or picks the account on the document. */
  const save = (again = false) => {
    if (server) {
      const miss = missingFields([['Account name', f.name], ['Under (group)', f.groupId]]); if (miss.length) { toast('err', `Fill in the required fields: ${miss.join(', ')}.`); return }
      const t = groupById(data, f.groupId)?.type; if (!t) return
      void serverAct(() => accountOnServer({ name: f.name, type: t, groupId: f.groupId }), r => msg(r.code, again)).then(r => { if (r) after(r.code, again) })
      return
    }
    const code = suggestLedgerCode(data, f.groupId)?.code
    if (!code) { toast('err', 'No free ledger code is left for this group.'); return }
    if (act(d => addAccountUnder(d, { ...f, code }), msg(code, again))) after(code, again)
  }
  const after = (code: string, again: boolean) => {
    const a = afterMasterSave({ pick, again })
    if (a === 'pick') { setPicked(pick!, code); closeDrawer() } else if (a === 'again') next(); else done('accounts', code)
  }
  /** "Save and add another" (round 7; before it, every Save from Masters, UAT 8 Dec: "new account, save"): the form stays open for the next account under the same group. */
  const next = () => { setF(x => ({ ...x, name: '' })); setTimeout(() => (document.querySelector('[data-testid="acc-name"]') as HTMLInputElement | null)?.focus(), 0) }
  return (
    <Drawer quick={!!pick} full={!pick} cancel={!pick} title="New ledger account" footer={<Actions>{offersAddAnother({ pick }) && <Btn perm={server ? ['finance', 'create'] : undefined} onClick={() => save(true)} data-testid="acc-save-again">Save and add another</Btn>}<Btn variant="primary" perm={server ? ['finance', 'create'] : undefined} onClick={() => save()} data-testid="acc-save">Save</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Ledger code" hint={sug ? `Automatic from the group: ${sug.basis}` : 'Automatic from the group'}><input value={sug?.code ?? ''} readOnly tabIndex={-1} className="auto-code" data-testid="acc-code" /></Field>
        <Field label="Account name" required={server}><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoFocus data-testid="acc-name" /></Field>
        <Field label="Under (group)" required={server} hint={g ? `${groupPath(data, g.id).join(' › ')} · ${g.type}` : undefined}><GroupSelect opts={opts} value={f.groupId} onChange={v => setF(x => ({ ...x, groupId: v }))} testid="acc-group" canAdd={server && can('finance', 'create')} /></Field>
      </div>
    </Drawer>
  )
}

/** A group picker indented like the tree. */
export function GroupSelect({ opts, value, onChange, testid, exclude, canAdd }: { opts: { group: AccountGroup; depth: number }[]; value: string; onChange: (v: string) => void; testid?: string; exclude?: (g: AccountGroup) => boolean
  /** Server: "+ New group…" opens a small popup (name, and the group it goes under) over the form; the new group is picked (UI gap audit). */
  canAdd?: boolean }) {
  const { serverAct } = useApp()
  const [adding, setAdding] = useState<{ name: string; parentId: string } | null>(null)
  const ref = useRef<HTMLSelectElement>(null)
  const close = () => { setAdding(null); setTimeout(() => ref.current?.focus(), 0) }
  const shown = opts.filter(o => !exclude?.(o.group))
  const save = () => { if (adding) void serverAct(() => groupCreateOnServer(adding), r => `Group ${r.name} created.`).then(r => { if (r) { onChange(r.id); close() } }) }
  const list = <select ref={ref} value={value} onChange={e => {
    if (e.target.value !== '__new__') { onChange(e.target.value); return }
    setAdding({ name: e.target.dataset.typed?.trim() ?? '', parentId: value || shown[0]?.group.id || '' })
  }} data-testid={testid}>{canAdd && <option value="__new__">+ New group…</option>}{shown.map(o => <option key={o.group.id} value={o.group.id}>{'\u00a0\u00a0\u00a0'.repeat(o.depth)}{o.group.name}</option>)}</select>
  if (!canAdd) return list
  return <span className="ms-pick">{list}
    {adding && <Modal title="New account group" onClose={close} actions={<><Btn onClick={close}>Cancel</Btn>
      <Btn variant="primary" disabled={!adding.name.trim() || !adding.parentId} onClick={save} data-testid={testid ? `${testid}-new-save` : 'grp-new-save'}>Add</Btn></>}>
      <div className="form-grid flat">
        <Field label="Group name" required><input autoFocus value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} data-testid={testid ? `${testid}-new-name` : 'grp-new-name'} /></Field>
        <Field label="Under" required><GroupSelect opts={opts} exclude={exclude} value={adding.parentId} onChange={v => setAdding({ ...adding, parentId: v })} testid={testid ? `${testid}-new-parent` : 'grp-new-parent'} /></Field>
      </div>
    </Modal>}
  </span>
}

/** Account group (Tally style). New: name it and pick what it goes under. Existing (main groups too): add a sub-group
 *  straight under it, bring accounts into it, and for your own groups rename, move or delete. */
export function GroupForm({ id, parentId }: { id?: string; parentId?: string }) {
  const { act: actLocal, closeDrawer, data, can, openDrawer, server, serverAct } = useApp()
  // on the server each step is saved there; the demo keeps its local books
  const act = (fn: (d: Data) => void, msg: string) => actLocal(fn, msg)
  const g = id ? groupById(data, id) : undefined
  const [f, setF] = useState({ name: g?.name ?? '', parentId: g?.parentId ?? parentId ?? 'g-indirect-exp' })
  const [sub, setSub] = useState('')
  const [bring, setBring] = useState('')
  const edit = can('finance', 'create')
  const parent = groupById(data, f.parentId)
  /** Round 7: a new group's own next steps (sub-groups, accounts moved into it) are on its panel, which takes the form's
   *  place, so closing it goes back to the chart, where the new group flashes. "Save and add another" keeps the form open. */
  const createGrp = (again = false) => {
    const msg = `${tf('Group {name} created.', { name: f.name.trim() })}${again ? nextLine('group') : ''}`
    const after = (made: string) => { markCreated(made); if (again) setF(x => ({ ...x, name: '' })); else openDrawer({ kind: 'group', id: made }, true) }
    if (server) { void serverAct(() => groupCreateOnServer(f), msg).then(r => { if (r) after(r.id) }); return }
    let made = ''; if (act(d => { made = createGroup(d, f).id }, msg)) after(made)
  }
  if (id && !g) return <Drawer title="Group not found"><p className="muted">This group was deleted.</p></Drawer>
  if (!g) return (
    <Drawer cancel title="New account group" subtitle="A group or sub-group to file ledger accounts under, as in Tally"
      footer={<Actions><Btn perm={['finance', 'create']} onClick={() => createGrp(true)} data-testid="grp-save-again">Save and add another</Btn><Btn perm={['finance', 'create']} variant="primary" onClick={() => createGrp()} data-testid="grp-save">Create group</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Group name" required={server}><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Dubai Debtors" data-testid="grp-name" /></Field>
        <Field label="Under" required={server} hint={parent ? `${groupPath(data, parent.id).join(' › ')}. Accounts in it will be ${parent.type.toLowerCase()} accounts.` : undefined}>
          <GroupSelect opts={groupOptions(data)} value={f.parentId} onChange={v => setF({ ...f, parentId: v })} testid="grp-parent" /></Field>
      </div>
    </Drawer>
  )
  const fixed = !!g.primary
  const addSub = () => {
    if (server) { void serverAct(() => groupCreateOnServer({ name: sub, parentId: g.id }), `Sub-group ${sub.trim()} added under ${g.name}.`).then(r => { if (r) setSub('') }); return }
    if (act(d => { createGroup(d, { name: sub, parentId: g.id }) }, `Sub-group ${sub.trim()} added under ${g.name}.`)) setSub('')
  }
  const inside = (x: AccountGroup) => { let y: AccountGroup | undefined = x; while (y) { if (y.id === g.id) return true; y = groupById(data, y.parentId) } return false }
  const accounts = data.accounts.filter(a => groupOf(data, a).id === g.id)
  const subs = childGroups(data, g.id)
  const others = data.accounts.filter(a => a.type === g.type && groupOf(data, a).id !== g.id)
  return (
    <Drawer title={g.name} subtitle={`${groupPath(data, g.id).join(' › ')} · ${g.type} group${fixed ? ' · main group (fixed)' : ''}`}
      footer={<Actions>
        {!fixed && <Btn perm={['finance', 'create']} onClick={() => { if (server) { void serverAct(() => groupDeleteOnServer(g.id), `Group ${g.name} deleted.`).then(r => { if (r) closeDrawer() }); return } if (act(d => deleteGroup(d, g.id), `Group ${g.name} deleted.`)) closeDrawer() }} data-testid="grp-delete">Delete group</Btn>}
        {!fixed && <Btn perm={['finance', 'create']} variant="primary" onClick={() => { if (server) { void serverAct(() => groupUpdateOnServer(g.id, f), 'Group saved.'); return } act(d => updateGroup(d, g.id, f), 'Group saved.') }} data-testid="grp-update">Save name and place</Btn>}
        {fixed && <Btn onClick={closeDrawer}>Close</Btn>}</Actions>}>
      <Section title="Add a sub-group here">
        <div className="grp-inline">
          <input value={sub} onChange={e => setSub(e.target.value)} placeholder={`e.g. a group inside ${g.name}`} disabled={!edit} data-testid="grp-sub-name" onKeyDown={e => { if (e.key === 'Enter' && sub.trim()) addSub() }} />
          <Btn perm={['finance', 'create']} variant="primary" disabled={!sub.trim()} onClick={addSub} data-testid="grp-sub-add">Add sub-group</Btn>
        </div>
        {subs.length > 0 ? <ul className="grp-list">{subs.map(c => <li key={c.id}><button className="link" onClick={() => openDrawer({ kind: 'group', id: c.id })} data-testid={`grp-open-${c.name}`}>{c.name}</button> <span className="small muted">{childGroups(data, c.id).length} sub-groups · {data.accounts.filter(a => groupOf(data, a).id === c.id).length} accounts</span></li>)}</ul>
          : <p className="small muted">No sub-groups yet. Sub-groups can have their own sub-groups, as deep as you need.</p>}
      </Section>
      <Section title={`Accounts directly in ${g.name}`}>
        {accounts.length ? <ul className="grp-list">{accounts.map(a => <li key={a.code}><button className="link" onClick={() => openDrawer({ kind: 'account', code: a.code })}>{a.code} · {a.name}</button></li>)}</ul> : <p className="small muted">None yet.</p>}
        <div className="grp-inline">
          <select value={bring} onChange={e => setBring(e.target.value)} disabled={!edit || !others.length} data-testid="grp-bring" aria-label="Account to move here">
            <option value="">Move an account here…</option>
            {others.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name} ({groupOf(data, a).name})</option>)}</select>
          <Btn perm={['finance', 'create']} disabled={!bring} onClick={() => { if (server) { const a = data.accounts.find(x => x.code === bring); if (a) void serverAct(() => renameAccountOnServer(a.code, a.name, g.id), 'Account moved.').then(r => { if (r) setBring('') }); return } if (act(d => updateAccount(d, bring, { groupId: g.id }), 'Account moved.')) setBring('') }} data-testid="grp-bring-go">Move here</Btn>
          <Btn perm={['finance', 'create']} onClick={() => openDrawer({ kind: 'account-new', groupId: g.id })} data-testid="grp-new-acc">New account here</Btn>
        </div>
      </Section>
      {fixed ? <p className="small muted">Main groups such as {g.name} are fixed, as in Tally: they can't be renamed or moved, but you can add as many sub-groups and accounts under them as you like.</p> : (
        <Section title="Name and place">
          <div className="form-grid">
            <Field label="Group name" required={server}><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} disabled={!edit} data-testid="grp-name" /></Field>
            <Field label="Under" required={server} hint={`Only ${g.type.toLowerCase()} groups, so its accounts keep their nature.`}>
              <GroupSelect opts={groupOptions(data, g.type)} value={f.parentId} onChange={v => setF({ ...f, parentId: v })} testid="grp-parent" exclude={inside} /></Field>
          </div>
        </Section>)}
    </Drawer>
  )
}

/** An existing ledger account: rename it or move it to another group of the same nature. */
export function AccountEditForm({ code }: { code: string }) {
  const { act, closeDrawer, data, navigate, can, server, serverAct } = useApp()
  const a = data.accounts.find(x => x.code === code)
  const [f, setF] = useState({ name: a?.name ?? '', groupId: a ? groupOf(data, a).id : '' })
  if (!a) return <Drawer title="Account not found"><p className="muted">No account {code}.</p></Drawer>
  return (
    <Drawer del={{ type: 'account', id: a.code }} title={`${a.code} · ${a.name}`} subtitle={`${groupPath(data, groupOf(data, a).id).join(' › ')} · ${a.type}${a.system ? ' · used by automatic postings' : ''}`}
      footer={<Actions><Btn onClick={() => { ss.set('qanat.glAccount', a.code); closeDrawer(); navigate({ module: 'finance', page: 'ledger' }) }} data-testid="acc-ledger">Open ledger</Btn>
        <Btn perm={['finance', 'create']} variant="primary" onClick={() => { if (server) { void serverAct(() => renameAccountOnServer(a.code, f.name, f.groupId), 'Account saved.').then(r => { if (r) closeDrawer() }); return } if (act(d => updateAccount(d, a.code, f), 'Account saved.')) closeDrawer() }} data-testid="acc-update">Save</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Account name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} disabled={!can('finance', 'create')} data-testid="acc-edit-name" /></Field>
        {server && <Field label="Nature" hint="An account keeps its nature; it moves only between groups of that nature."><input value={a.type} disabled data-testid="acc-edit-type" /></Field>}
        {<Field label="Under (group)" hint={`Only ${a.type.toLowerCase()} groups: the account's nature stays ${a.type}.`}><GroupSelect opts={groupOptions(data, a.type)} value={f.groupId} onChange={v => setF({ ...f, groupId: v })} testid="acc-edit-group" /></Field>}
      </div>
    </Drawer>
  )
}

export function UnitForm({ pick, compound, typed }: { pick?: string; compound?: boolean; typed?: string }) {
  const { idx, act, closeDrawer, setPicked, server, serverAct } = useApp()
  const done = useMasterDone()
  const simple = simpleUnits(idx.data)
  const [type, setType] = useState<'simple' | 'compound'>(compound ? 'compound' : 'simple')
  const [f, setF] = useState({ symbol: (typed ?? '').toUpperCase().replace(/\s+/g, ''), name: '', whole: true, uqc: '' })
  const [c, setC] = useState({ first: '', factor: 0, second: '' })
  const msg = (code: string, again: boolean) => `${tf('Unit {code} added.', { code })}${pick || !again ? '' : nextLine('unit')}`
  /** Round 7: a simple unit is picked on the document that asked for it; else the form closes onto the list (the new unit
   *  flashes), or with "Save and add another" stays open, blank, for the next one. */
  const after = (code: string, again: boolean) => {
    const a = afterMasterSave({ pick, again })
    if (a === 'pick') { if (type === 'simple') setPicked(pick!, code); closeDrawer() }
    else if (a === 'again') { setF(x => ({ symbol: '', name: '', whole: x.whole, uqc: '' })); setC({ first: '', factor: 0, second: '' }) }
    else done('units', code)
  }
  const save = (again = false) => {
    if (server && type === 'compound') { void serverAct(() => compoundUnitOnServer(c), r => msg(r.code, again)).then(r => { if (r) after(r.code, again) }); return }
    if (server && type === 'simple') { void serverAct(() => unitOnServer({ code: f.symbol, name: f.name, whole: f.whole, uqc: f.uqc }), r => msg(r.code, again)).then(r => { if (r) after(r.code, again) }); return }
    let code = ''
    if (act(d => { code = type === 'simple' ? addUnit(d, { code: f.symbol, name: f.name, whole: f.whole }) : addCompoundUnit(d, c); if (type === 'simple' && f.uqc.trim()) setUnitUqc(d, code, { uqc: f.uqc }) }, () => msg(code, again))) after(code, again)
  }
  const preview = c.first && c.second && c.factor > 1 ? compoundName(c) : ''
  return (
    <Drawer quick={!!pick} full={!pick} cancel={!pick} title="New unit" subtitle="A simple unit is one you count in, such as PCS, BOX or KG. A compound unit is made of two of them, such as BOX of 12 PCS." footer={<Actions>{offersAddAnother({ pick }) && <Btn onClick={() => save(true)} data-testid="unit-save-again">Save and add another</Btn>}<Btn variant="primary" onClick={() => save()} data-testid="unit-save">Create unit</Btn></Actions>}>
      <div className="seg" role="radiogroup" aria-label="Unit type">
        <button role="radio" aria-checked={type === 'simple'} className={`seg-btn${type === 'simple' ? ' on' : ''}`} onClick={() => setType('simple')} data-testid="unit-type-simple">{tx('Simple unit')}</button>
        <button role="radio" aria-checked={type === 'compound'} className={`seg-btn${type === 'compound' ? ' on' : ''}`} onClick={() => setType('compound')} data-testid="unit-type-compound">{tx('Compound unit')}</button>
      </div>
      {type === 'simple' ? <div className="form-grid">
        <Field label="Unit" required={server} hint="As printed on documents: BOX, CTN, KG, SQM"><input value={f.symbol} onChange={e => setF({ ...f, symbol: e.target.value.toUpperCase().replace(/\s+/g, '') })} placeholder="e.g. PLT" data-testid="unit-symbol" /></Field>
        <Field label="Description (optional)"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Pallet" data-testid="unit-name" /></Field>
        <Field label="UQC (optional)" hint="Unit Quantity Code for e-invoices"><input value={f.uqc} onChange={e => setF({ ...f, uqc: e.target.value.toUpperCase().slice(0, 10) })} placeholder="e.g. BX" data-testid="unit-uqc" /></Field>
        <label className="check-row"><input type="checkbox" checked={f.whole} onChange={e => setF({ ...f, whole: e.target.checked })} /> Whole units only (no 2.5 of it)</label>
      </div> : <>
        <div className="form-grid compound-grid">
          <Field label="First unit (bigger)" required={server}><select value={c.first} onChange={e => setC({ ...c, first: e.target.value })} data-testid="cu-first"><option value="">Choose…</option>{simple.filter(u => u.code !== c.second).map(u => <option key={u.code} value={u.code}>{u.code} · {u.name}</option>)}</select></Field>
          <Field label="Holds (conversion)" required={server}><input type="number" min={2} step={1} value={c.factor || ''} onChange={e => setC({ ...c, factor: Number(e.target.value) })} placeholder="e.g. 12" data-testid="cu-factor" /></Field>
          <Field label="Second unit (smaller)" required={server}><select value={c.second} onChange={e => setC({ ...c, second: e.target.value })} data-testid="cu-second"><option value="">Choose…</option>{simple.filter(u => u.code !== c.first).map(u => <option key={u.code} value={u.code}>{u.code} · {u.name}</option>)}</select></Field>
        </div>
        {c.first && c.second && compoundUnits(idx.data).some(u => u.compound!.first === c.first && u.compound!.second === c.second) && <p className="small muted" data-testid="cu-existing">Already set up: {compoundUnits(idx.data).filter(u => u.compound!.first === c.first && u.compound!.second === c.second).map(u => u.code).join(', ')}. You can add another size; only the same size twice is refused.</p>}
        <p className="small" data-testid="cu-preview">{preview ? <>This creates <b>{preview}</b>: one {c.first} = {c.factor} {c.second}. When an item counted in {c.second} gets a {c.first} pack, the {c.factor} is filled in for you.</> : <span className="muted">Pick both units from the list and how many of the second make one of the first, for example BOX of 12 PCS. A new unit can be added as a simple unit first.</span>}</p>
      </>}
    </Drawer>
  )
}

/** Customer rating from their own history: grade, score parts and what to do. */
function CustomerRatingSection({ id }: { id: string }) {
  const { idx } = useApp()
  const r = customerRating(idx.data, id)
  const parts: [string, number, number][] = [['Pays on time', r.parts.onTime, 40], ['Nothing long overdue', r.parts.overdue, 25], ['Margin', r.parts.margin, 20], ['Few returns', r.parts.returns, 10], ['Buys regularly', r.parts.regular, 5]]
  return <Section title="Rating from their history">
    <div data-testid="party-rating">
      <p><GradeChip r={r} /> <span className="small">{r.advice}</span></p>
      <table className="dt compact-table"><tbody>{parts.map(([l, v, max]) => <tr key={l}><td>{l}</td><td className="num">{v} / {max}</td></tr>)}<tr><td><b>Score</b></td><td className="num"><b>{r.score} / 100</b></td></tr></tbody></table>
      <p className="small muted">{r.invoices} invoice{r.invoices === 1 ? '' : 's'}{r.paidOnTimePct !== null ? ` · ${r.paidOnTimePct}% paid on time` : ''}{r.avgDaysLate ? ` · on average ${Math.round(r.avgDaysLate)} days late` : ''}{r.marginPct !== null ? ` · margin ${r.marginPct}%` : ''}{r.returnsPct ? ` · returns ${r.returnsPct}%` : ''}</p>
      {r.reasons.length > 0 && <ul className="plain small">{r.reasons.map(x => <li key={x}>{x}</li>)}</ul>}
    </div>
  </Section>
}
function SupplierRatingSection({ id }: { id: string }) {
  const { idx } = useApp()
  const c = scorecards(idx.data).find(x => x.supplierId === id)
  return <Section title="Rating from their history">
    <div data-testid="party-rating">{c ? <p><span className={cx('pchip grade-chip', c.grade === 'D' ? 'grade-neg' : c.grade === 'C' ? 'grade-warn' : 'grade-pos')} data-testid="grade-chip">{tf('Rated {grade} · {score}', { grade: c.grade, score: c.score })}</span> <span className="small">{supplierRatingLine(c)}</span></p>
      : <p className="small muted">{tx('No purchase orders in the last 12 months, so no rating yet.')}</p>}</div>
  </Section>
}

/** A customer that is also a supplier: link the two records, one combined balance, and set one off against the other. */
function CounterpartSection({ type, id }: { type: 'customers' | 'suppliers'; id: string }) {
  const { idx, act, user, can, openDrawer, server, serverAct } = useApp()
  const d = idx.data
  const p = d[type].find(x => x.id === id)!
  // on the server, linking creates or changes a record on both sides, so it needs create rights for customers and for suppliers
  const canLink = server ? (can('crm', 'create') || can('sales', 'create')) && (can('crm', 'create') || can('procurement', 'create')) : can('crm', 'create')
  const otherType = type === 'customers' ? 'suppliers' : 'customers'
  const otherLabel = otherType === 'suppliers' ? 'supplier' : 'customer'
  const nb = netBalance(d, type, id)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkTo, setLinkTo] = useState('')
  const [setOff, setSetOff] = useState<{ amount: string; date: string; note: string } | null>(null)
  const sameName = d[otherType].filter(x => !x.counterpartId && x.name.trim().toLowerCase() === p.name.trim().toLowerCase())
  const contras = (d.contras ?? []).filter(c => nb && c.customerId === nb.customer.id)
  // round 8: said in the reader's language (the supplier panel read English in Arabic)
  const cpw = counterpartWords(otherType)
  if (!nb) return <Section title={tx(cpw.ask)}>
    <p className="small muted">{tf(cpw.why, { name: p.name })}</p>
    {sameName.length > 0 && <p className="small" data-testid="cp-hint">{tx(cpw.same)} <b>{sameName[0].code} · {sameName[0].name}</b>.</p>}
    {canLink && !linkOpen && <Btn onClick={() => { setLinkTo(sameName[0]?.id ?? ''); setLinkOpen(true) }} data-testid="cp-link">{tx(cpw.also)}</Btn>}
    {linkOpen && <Modal title={cpw.also} onClose={() => setLinkOpen(false)} actions={<>
      <Btn onClick={() => setLinkOpen(false)}>Cancel</Btn>
      <Btn variant="primary" data-testid="cp-link-save" onClick={() => { if (server) { const nm = d[otherType].find(x => x.id === linkTo)?.name; void serverAct(() => linkPartyOnServer(type, id, linkTo || undefined), () => linkTo ? `Linked to the ${otherLabel} ${nm}.` : `${otherLabel[0].toUpperCase() + otherLabel.slice(1)} record created and linked.`).then(r => { if (r) setLinkOpen(false) }); return } let o = ''; if (act(dd => { o = linkCounterpart(dd, type, id, user.id, linkTo || undefined).name }, () => linkTo ? `Linked to the ${otherLabel} ${o}.` : `${otherLabel[0].toUpperCase() + otherLabel.slice(1)} record created and linked.`)) setLinkOpen(false) }}>Link</Btn></>}>
      <Field label={`${otherLabel[0].toUpperCase() + otherLabel.slice(1)} record`} helpId="linked-party-record"><WrapSelect value={linkTo} onChange={e => setLinkTo(e.target.value)} data-testid="cp-link-to">
        <option value="">Create a new {otherLabel} with the same details</option>
        {d[otherType].filter(x => !x.counterpartId).map(x => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</WrapSelect></Field>
    </Modal>}
  </Section>
  const other = type === 'customers' ? nb.supplier : nb.customer
  return <Section title={tx(cpw.combined)}>
    <div data-testid="cp-balance">
      <p className="small">{tx(cpw.linked)} <button className="link" onClick={() => openDrawer({ kind: 'party', type: otherType, id: other.id })} data-testid="cp-open">{other.code} · {other.name}</button></p>
      <KV items={[['They owe us (receivable)', fmtAED(nb.receivable)], ['We owe them (payable)', fmtAED(nb.payable)], ['Net', <b key="n" data-testid="cp-net">{nb.summary}</b>]]} />
      <div className="inline-form">
        {can('finance', 'post') && nb.canSetOff > 0.005 && <Btn variant="primary" onClick={() => setSetOff({ amount: String(nb.canSetOff), date: today(), note: '' })} data-testid="cp-contra">Set off {fmtAED(nb.canSetOff)}</Btn>}
        {canLink && contras.length === 0 && <button className="link small" onClick={() => server ? void serverAct(() => unlinkPartyOnServer(type, id), 'Unlinked.') : act(dd => unlinkCounterpart(dd, type, id, user.id), 'Unlinked.')} data-testid="cp-unlink">{tx('Unlink')}</button>}
      </div>
      {contras.length > 0 && <table className="dt compact-table" data-testid="cp-contras"><thead><tr><th>{tx('Contra')}</th><th>{tx('Date')}</th><th className="num">{tx('Amount')}</th><th>{tx('Journal')}</th></tr></thead>
        <tbody>{contras.map(c => <tr key={c.id}><td>{c.no}</td><td>{fmtDate(c.date)}</td><td className="num">{fmtAED(c.amount)}</td><td>{c.journalNo ?? d.journals.find(j => j.id === c.journalId)?.no}</td></tr>)}</tbody></table>}
    </div>
    {setOff && <Modal title="Set off receivable against payable" onClose={() => setSetOff(null)} actions={<>
      <Btn onClick={() => setSetOff(null)}>Cancel</Btn>
      <Btn variant="primary" data-testid="cp-contra-save" onClick={() => { if (server) { void serverAct(() => contraOnServer({ partyId: nb.customer.id, amount: Number(setOff.amount), date: setOff.date, notes: setOff.note }), r => `Contra ${r.docNo} posted: AED ${Number(r.amount).toFixed(2)} set off.`).then(r => { if (r) setSetOff(null) }); return } let no = ''; if (act(dd => { no = postContra(dd, { customerId: nb.customer.id, amount: Number(setOff.amount), date: setOff.date, note: setOff.note }, user.id).no }, () => `Contra ${no} posted: AED ${Number(setOff.amount).toFixed(2)} set off.`)) setSetOff(null) }}>Post contra</Btn></>}>
      <p className="small">Clears the oldest invoices of {nb.customer.name} against the oldest bills of {nb.supplier.name}, and posts Dr Accounts Payable, Cr Accounts Receivable. At most {fmtAED(nb.canSetOff)}.</p>
      <Field label="Amount (AED)"><input type="number" min={0} max={nb.canSetOff} step={0.01} value={setOff.amount} onChange={e => setSetOff({ ...setOff, amount: e.target.value })} data-testid="cp-contra-amount" /></Field>
      <Field label="Date"><input type="date" value={setOff.date} onChange={e => setSetOff({ ...setOff, date: e.target.value })} /></Field>
      <Field label="Note"><input value={setOff.note} onChange={e => setSetOff({ ...setOff, note: e.target.value })} placeholder="e.g. Agreed with their accounts team" /></Field>
    </Modal>}
  </Section>
}

/** A new salesman by name, from a salesman dropdown ("+ New salesman") or Masters › Salesmen (UAT 8 Dec). On the server
 *  they do not sign in: sales are credited to them all the same. Someone who should sign in is added as a user first. */
export function SalesmanForm({ pick, typed }: { pick?: string; typed?: string }) {
  const { idx, act, closeDrawer, setPicked, user, server, serverAct, toast } = useApp()
  const [f, setF] = useState({ name: typed?.trim() ?? '', phone: '', area: '', branchId: '', target: 0 })
  const twin = f.name.trim() ? salesmenOf(idx.data).find(m => m.active && m.name.trim().toLowerCase() === f.name.trim().toLowerCase()) : undefined
  const save = () => {
    if (!f.name.trim()) { toast('err', 'Fill in the required fields: Name.'); return }
    if (server) {
      void serverAct(() => salesmanNewOnServer({ ...f, branchId: f.branchId || undefined }), r => `Salesman ${r.name} (${r.code}) added.${pick ? '' : ' Enter the next salesman.'}`)
        .then(r => { if (!r) return; if (pick) { setPicked(pick, r.id); closeDrawer() } else setF({ name: '', phone: '', area: '', branchId: f.branchId, target: 0 }) })
      return
    }
    let id = ''
    if (act(d => { id = saveSalesman(d, { name: f.name, phone: f.phone, email: '', area: f.area, target: f.target, active: true, ...(f.branchId ? { branchId: f.branchId } : {}) }, user.id).id }, `Salesman ${f.name.trim()} added.`)) {
      if (pick) { setPicked(pick, id); closeDrawer() } else setF({ name: '', phone: '', area: '', branchId: f.branchId, target: 0 })
    }
  }
  return (
    <Drawer quick={!!pick} cancel={!pick} title="New salesman" subtitle="Who sells: staff or an outside agent. Sales are credited to them on orders and invoices." footer={<Actions><Btn variant="primary" onClick={save} data-testid="smn-save">Save</Btn></Actions>}>
      <div className="form-grid flat" data-testid="smn-form">
        <Field label="Name" required wide><input autoFocus value={f.name} onChange={e => setF({ ...f, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') save() }} data-testid="smn-name" /></Field>
        <Field label="Phone"><input value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} data-testid="smn-phone" /></Field>
        <Field label="Area / route"><input value={f.area} onChange={e => setF({ ...f, area: e.target.value })} placeholder="e.g. Dubai projects" data-testid="smn-area" /></Field>
        <Field label="Branch"><select value={f.branchId} onChange={e => setF({ ...f, branchId: e.target.value })} data-testid="smn-branch"><option value="">All branches</option>{idx.data.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
        <Field label="Monthly target (AED)"><input type="number" min={0} step={1000} value={f.target} onChange={e => setF({ ...f, target: Number(e.target.value) || 0 })} data-testid="smn-target" /></Field>
      </div>
      {twin && <p className="small warn-text" data-testid="smn-twin">There is already a salesman called {twin.name}.</p>}
      {server && <p className="small muted">They do not sign in. To let a salesman sign in, add them in Settings › Users & Roles and set them up in Masters › Salesmen.</p>}
    </Drawer>
  )
}
