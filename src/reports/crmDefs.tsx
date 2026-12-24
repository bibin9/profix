/* eslint-disable @typescript-eslint/no-explicit-any */
/* The CRM reports of BRD CRM-13 that no other screen gives (CRM stage 2c). Each is an ordinary report: it takes its dates,
   salesperson, customer and item from the filter bar and its branch from the top of the page, sorts, groups, exports, prints
   and saves like the rest, and each row opens the record behind it. The rows come from src/lib/crmReports.ts. */
import type { ReactNode } from 'react'
import { t, tf } from '../lib/i18n'
import type { Filters } from '../lib/types'
import type { Col, Row } from '../components/DataTable'
import { fmtAED, fmtQty } from '../lib/util'
import { campaignRows, complaintRows, customerValueRows, dealAgeRows, followRows, funnelRows, funnelSteps, leadRows, lostRows, personRows, quietRows, quoteRows, retentionRows, type CrmFilter } from '../lib/crmReports'
import type { BuildCtx, ReportDef } from './defs'
import { chartFrom, rw } from './reportBits'

const crm = (f: Filters): CrmFilter => ({ from: f.from, to: f.to, asOf: f.asOf, branch: f.branch, customer: f.customer, sku: f.sku, person: f.person, city: f.city })
const total = (rs: Row[], k: string) => rs.reduce((s, r) => s + (Number(r[k]) || 0), 0)
/** Nothing to divide by is said with a dash, never as 0. */
const NONE = null as unknown as number
const share = (part: string, whole: string) => (rs: Row[]) => { const w = total(rs, whole); return w ? total(rs, part) / w : NONE }
const average = (k: string) => (rs: Row[]) => { const v = rs.filter(r => r[k] != null); return v.length ? Math.round((total(v, k) / v.length) * 10) / 10 : NONE }
const percent = (v: number | null) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`)
const number = (v: number | null) => (v == null ? '—' : fmtQty(v))
/** A chart with nothing but zeros says nothing, so it is left out. */
const drawn = <T extends { data: { value: number }[] }>(c: T): T | undefined => (c.data.some(x => x.value) ? c : undefined)
const words = (k: string, label: string, o: Partial<Col> = {}): Col => ({ key: k, label, render: r => rw(r[k]), ...o })
/** A yes or no on each record that counts up in the totals. */
const tick = (k: string, label: string, o: Partial<Col> = {}): Col => ({ key: k, label, type: 'num', total: true, render: r => (r[k] ? t('Yes') : <span className="muted">{t('No')}</span>), ...o })
/** A rate that only means something for several records together, so it is shown on totals and not on a single row. */
const rate = (label: string, part: string, whole: string, title: string): Col => ({ key: `rate_${part}`, label, type: 'pct', total: true, totalFn: share(part, whole), render: () => <span className="muted">—</span>, value: () => '', noSort: true, title })
const count = (rows: Row[], key: string) => ({ data: chartFrom(rows, key, () => 1), whole: chartFrom(rows, key, () => 1, 500) })
const link = (label: ReactNode, run: () => void, name: string) => <button type="button" className="link" aria-label={name} onClick={e => { e.stopPropagation(); run() }}>{label}</button>
const id = <T extends { id: string }>(rows: T[]): Row[] => rows.map(r => ({ ...r, _id: r.id }))
const days = (k: string, label: string, o: Partial<Col> = {}): Col => ({ key: k, label, type: 'num', ...o })
const PEOPLE = words('owner', 'Salesperson')
const MONEY = 'Values are before VAT, in the company currency.'

const leadConversion: ReportDef = {
  id: 'crm-leads', title: 'Lead Conversion', short: 'Lead Conversion', defaultDays: 90, defaultGroupBy: 'owner', noWarehouse: true,
  description: 'Leads that came in during the period, how many became customers and how long it took.',
  method: 'Leads are counted by the day they were added. Conversion is the leads converted until today divided by all leads added in the period, whatever their status. First contact is the first call, visit, meeting, email or task marked done for the lead. Open leads can still convert, so a recent period reads lower at first.',
  filters: ['range', 'branch', 'sku', 'person', 'city'],
  build: ({ idx, f }) => {
    const rows = id(leadRows(idx, crm(f)))
    return { rows, groupable: ['owner', 'source', 'status', 'month', 'branch', 'city', 'industry', 'campaign'],
      facts: rs => [{ id: 'rate', label: 'Lead conversion', value: percent(share('converted', 'leads')(rs)), note: tf('{n} of {total} leads', { n: total(rs, 'converted'), total: rs.length }) }, { id: 'avg', label: 'Average days to convert', value: number(average('days')(rs)) }],
      chart: drawn({ title: 'Leads by status', kind: 'bar', segmentKey: 'status', valueType: 'count', ...count(rows, 'status') }),
      cols: [{ key: 'no', label: 'Lead number', locked: true }, { key: 'created', label: 'Added', type: 'date' }, { key: 'name', label: 'Name' }, { key: 'company', label: 'Company' }, PEOPLE, words('source', 'Source'), words('status', 'Status'),
        { key: 'estValue', label: 'Estimated value', type: 'aed', total: true }, tick('converted', 'Converted'), rate('Conversion %', 'converted', 'leads', 'Leads converted divided by all leads added in the period'),
        days('firstTouch', 'Days to first contact', { total: true, totalFn: average('firstTouch'), title: 'The total is the average of the leads contacted' }), days('days', 'Days to convert', { total: true, totalFn: average('days'), title: 'The total is the average of the leads converted' }),
        { key: 'month', label: 'Month', defaultHidden: true }, words('branch', 'Branch', { defaultHidden: true }), words('city', 'City', { defaultHidden: true }), words('industry', 'Industry', { defaultHidden: true }), words('campaign', 'Campaign', { defaultHidden: true })],
      empty: 'No leads were added in this period for the selected filters.' }
  },
  rowOpen: r => ({ kind: 'lead', id: r.id }),
}

const sources: ReportDef = {
  id: 'crm-sources', title: 'Lead Source Effectiveness', short: 'Lead Sources', defaultDays: 180, defaultGroupBy: 'source', noWarehouse: true,
  description: 'What each lead source led to: leads qualified, quoted and won, and the value won.',
  method: `Leads are counted by the day they were added, with the deal each became until today. Qualified counts leads qualified or converted. Quoted and won are the value of that deal. Won per lead is the value won divided by all leads from the source. ${MONEY}`,
  filters: ['range', 'branch', 'sku', 'person', 'city'],
  build: ({ idx, f }) => {
    const rows = id(leadRows(idx, crm(f)))
    return { rows, groupable: ['source', 'campaign', 'owner', 'industry', 'city', 'month', 'branch'],
      facts: rs => [{ id: 'rate', label: 'Lead conversion', value: percent(share('converted', 'leads')(rs)), note: tf('{n} of {total} leads', { n: total(rs, 'converted'), total: rs.length }) }],
      chart: drawn({ title: 'Leads by source', kind: 'bar', segmentKey: 'source', valueType: 'count', ...count(rows, 'source') }),
      cols: [{ key: 'no', label: 'Lead number', locked: true }, words('source', 'Source'), { key: 'created', label: 'Added', type: 'date' }, { key: 'company', label: 'Company' }, PEOPLE,
        tick('leads', 'Leads', { render: () => 1 }), tick('qualified', 'Qualified'), tick('converted', 'Converted'), rate('Conversion %', 'converted', 'leads', 'Leads converted divided by all leads added in the period'),
        { key: 'dealNo', label: 'Deal' }, { key: 'quoted', label: 'Quoted value', type: 'aed', total: true }, tick('won', 'Deals won'), { key: 'wonValue', label: 'Value won', type: 'aed', total: true },
        { key: 'each', label: 'Won per lead', type: 'aed', total: true, totalFn: rs => (rs.length ? total(rs, 'wonValue') / rs.length : 0), render: () => <span className="muted">—</span>, value: () => '', noSort: true, defaultHidden: true },
        words('campaign', 'Campaign', { defaultHidden: true }), words('industry', 'Industry', { defaultHidden: true }), words('city', 'City', { defaultHidden: true }), { key: 'month', label: 'Month', defaultHidden: true }, words('branch', 'Branch', { defaultHidden: true })],
      empty: 'No leads were added in this period for the selected filters.' }
  },
  rowOpen: r => ({ kind: 'lead', id: r.id }),
}

const funnel: ReportDef = {
  id: 'crm-funnel', title: 'Sales Funnel', short: 'Sales Funnel', defaultDays: 180, noWarehouse: true,
  description: 'How far leads and deals got: from lead to contacted, qualified, deal, quotation and won.',
  method: `Each row is one piece of business, counted by the day it started: a lead together with the deal it became, or a deal opened without a lead. A step counts everything that got that far or further, until today. Carried on is the part of the step before that went on; deals opened without a lead join at Deal opened and are left out of the step before. A lost deal stays at the furthest step it reached. ${MONEY}`,
  filters: ['range', 'branch', 'person', 'city'],
  build: ({ idx, f }) => {
    const src = funnelRows(idx, crm(f)), rows = id(src), steps = funnelSteps(src), most = Math.max(1, ...steps.map(s => s.count))
    return { rows, groupable: ['step', 'state', 'owner', 'source', 'month', 'branch'],
      facts: () => [{ id: 'win', label: 'Reached Won', value: percent(src.length ? steps[5]!.count / src.length : 0), note: tf('{n} of {total}', { n: steps[5]!.count, total: src.length }) }],
      chart: drawn({ title: 'Furthest step reached', kind: 'bar', segmentKey: 'step', valueType: 'count', data: steps.map(s => ({ name: s.step, value: src.filter(r => r.step === s.step).length })) }),
      extraTitle: 'Funnel', extra: src.length > 0 && <table className="dt compact-table" data-testid="funnel-steps" aria-label={t('Funnel')}><thead><tr><th>{t('Step')}</th><th className="num">{t('Reached')}</th><th aria-hidden /><th className="num">{t('Started here')}</th><th className="num">{t('Carried on')}</th><th className="num">{t('Value')}</th></tr></thead>
        <tbody>{steps.map(s => <tr key={s.step} data-step={s.step}><td>{t(s.step)}</td><td className="num"><b>{s.count}</b></td><td className="crm-funnel-cell"><span className="cf-bar"><i style={{ width: `${(s.count / most) * 100}%` }} /></span></td><td className="num">{s.started || '—'}</td><td className="num">{s.through == null ? '—' : percent(s.through)}</td><td className="num">{fmtAED(s.value)}</td></tr>)}</tbody></table>,
      cols: [{ key: 'no', label: 'Number', locked: true }, { key: 'date', label: 'Started', type: 'date' }, { key: 'title', label: 'Business' }, PEOPLE, words('source', 'Source'), words('step', 'Furthest step'), words('state', 'Now'), { key: 'value', label: 'Value', type: 'aed', total: true },
        { key: 'month', label: 'Month', defaultHidden: true }, words('branch', 'Branch', { defaultHidden: true })],
      empty: 'No leads or deals started in this period for the selected filters.' }
  },
  rowOpen: r => ({ kind: r.kind === 'deal' ? 'deal' : 'lead', id: r.id }),
}

const dealAge: ReportDef = {
  id: 'crm-ageing', title: 'Open Deals Ageing', short: 'Deals Ageing', noWarehouse: true,
  description: 'How long each open deal has been open, in its stage and without anything happening.',
  method: `Open deals as they stand today. Days open count from the day the deal was made, days in stage from its last move, and quiet days from the last change, activity or quotation. Weighted value is the value times the chance of its stage in CRM Settings. When one item is chosen, the value is that item's lines only. ${MONEY}`,
  filters: ['branch', 'customer', 'sku', 'person', 'city'],
  build: ({ idx, f }) => {
    const rows = id(dealAgeRows(idx, crm(f)))
    return { rows, groupable: ['band', 'stage', 'owner', 'customer', 'city', 'branch'],
      facts: rs => [{ id: 'avg', label: 'Average days open', value: number(average('days')(rs)) }, { id: 'late', label: 'Past their close date', value: String(rs.filter(r => r.late > 0).length) }],
      chart: drawn({ title: 'Open value by age', kind: 'bar', segmentKey: 'band', valueType: 'aed', data: chartFrom(rows, 'band', r => r.value) }),
      cols: [{ key: 'no', label: 'Deal', locked: true }, { key: 'title', label: 'Title' }, { key: 'customer', label: 'Customer' }, PEOPLE, { key: 'stage', label: 'Stage', render: r => t(r.stage) }, { key: 'created', label: 'Opened', type: 'date', defaultHidden: true },
        days('days', 'Days open', { total: true, totalFn: average('days'), title: 'The total is the average' }), days('inStage', 'Days in stage', { total: true, totalFn: average('inStage'), title: 'The total is the average' }), days('quiet', 'Quiet days'), { key: 'close', label: 'Expected close', type: 'date' }, days('late', 'Days past close', { render: r => (r.late ? <b className="warn-text">{r.late}</b> : <span className="muted">—</span>) }),
        words('band', 'Age band', { defaultHidden: true }), { key: 'value', label: 'Value', type: 'aed', total: true }, { key: 'weighted', label: 'Weighted value', type: 'aed', total: true }, words('city', 'City', { defaultHidden: true }), words('branch', 'Branch', { defaultHidden: true })],
      empty: 'No open deals for the selected filters.' }
  },
  rowOpen: r => ({ kind: 'deal', id: r.id }),
}

const lost: ReportDef = {
  id: 'crm-lost', title: 'Lost Deals', short: 'Lost Deals', defaultDays: 180, defaultGroupBy: 'reason', noWarehouse: true,
  description: 'Deals lost in the period with the reason, the competitor and the stage they were lost from.',
  method: `Deals are counted by the day they were marked lost. A deal opened again leaves the report. When one item is chosen, the value is that item's lines only. Lost enquiries and declined quotations have their own reports. ${MONEY}`,
  filters: ['range', 'branch', 'customer', 'sku', 'person', 'city'],
  build: ({ idx, f }) => {
    const rows = id(lostRows(idx, crm(f)))
    return { rows, groupable: ['reason', 'competitor', 'from', 'owner', 'customer', 'source', 'month', 'city', 'branch'],
      chart: drawn({ title: 'Value lost by reason', kind: 'bar', segmentKey: 'reason', valueType: 'aed', data: chartFrom(rows, 'reason', r => r.value), whole: chartFrom(rows, 'reason', r => r.value, 500) }),
      cols: [{ key: 'no', label: 'Deal', locked: true }, { key: 'lostOn', label: 'Lost on', type: 'date' }, { key: 'title', label: 'Title' }, { key: 'customer', label: 'Customer' }, PEOPLE, words('reason', 'Lost reason'), words('competitor', 'Competitor'), { key: 'from', label: 'Lost from', render: r => t(r.from) },
        days('days', 'Days open', { total: true, totalFn: average('days'), title: 'The total is the average' }), tick('deals', 'Deals', { render: () => 1, defaultHidden: true }), { key: 'value', label: 'Value lost', type: 'aed', total: true }, words('source', 'Source', { defaultHidden: true }), { key: 'month', label: 'Month', defaultHidden: true }, words('city', 'City', { defaultHidden: true }), words('branch', 'Branch', { defaultHidden: true })],
      empty: 'No deals were lost in this period for the selected filters.' }
  },
  rowOpen: r => ({ kind: 'deal', id: r.id }),
}

const quotes: ReportDef = {
  id: 'crm-conversion', title: 'Quotation Conversion', short: 'Quotation Conversion', defaultDays: 90, defaultGroupBy: 'owner', noWarehouse: true,
  description: 'Quotations sent to customers and how many were accepted, in number and in value.',
  method: `Quotations are counted by their date once they have gone to the customer: waiting, accepted, declined or expired. Drafts, those waiting for approval or ready to send, and versions replaced by a newer one are left out. Conversion is the quotations accepted until today divided by all of them. Accepted value leaves out the lines the customer declined. The salesperson is the owner of the deal or enquiry, else whoever made the quotation. ${MONEY}`,
  filters: ['range', 'branch', 'customer', 'sku', 'person', 'city'],
  build: ({ idx, f }) => {
    const rows = id(quoteRows(idx, crm(f)))
    return { rows, groupable: ['owner', 'result', 'customer', 'from', 'month', 'city', 'branch'],
      facts: rs => [{ id: 'rate', label: 'Quotation conversion', value: percent(share('accepted', 'quotes')(rs)), note: tf('{n} of {total} quotations', { n: total(rs, 'accepted'), total: rs.length }) }],
      chart: drawn({ title: 'Quoted value by result', kind: 'bar', segmentKey: 'result', valueType: 'aed', data: chartFrom(rows, 'result', r => r.value) }),
      cols: [{ key: 'no', label: 'Quotation number', locked: true }, { key: 'date', label: 'Date', type: 'date' }, { key: 'customer', label: 'Customer' }, PEOPLE, words('from', 'Made from'), words('result', 'Result'), { key: 'value', label: 'Quoted value', type: 'aed', total: true }, { key: 'acceptedValue', label: 'Accepted value', type: 'aed', total: true },
        tick('accepted', 'Was accepted'), rate('Conversion %', 'accepted', 'quotes', 'Quotations accepted divided by all quotations sent in the period'), { key: 'valueRate', label: 'Value conversion %', type: 'pct', total: true, totalFn: share('acceptedValue', 'value'), value: r => (r.value ? r.acceptedValue / r.value : 0), defaultHidden: true },
        days('days', 'Days to accept', { total: true, totalFn: average('days'), title: 'The total is the average of the quotations accepted' }), { key: 'month', label: 'Month', defaultHidden: true }, words('city', 'City', { defaultHidden: true }), words('branch', 'Branch', { defaultHidden: true })],
      empty: 'No quotations went out in this period for the selected filters.' }
  },
  rowOpen: r => ({ kind: 'quote', id: r.id }),
}

const inactive: ReportDef = {
  id: 'crm-inactive', title: 'Inactive Customers', short: 'Inactive Customers', noWarehouse: true,
  description: 'Customers with no invoice for more than 30 days, and those who never bought.',
  method: `Days count from the last invoice until the as-of date. Usually buys every is the average time between a customer's invoices. Last contact is the last activity marked done with the customer or on one of its deals. Customers switched off, merged into another or of the same group are left out. ${MONEY}`,
  filters: ['asOf', 'branch', 'customer', 'person', 'city'],
  build: ({ idx, f }) => {
    const rows = id(quietRows(idx, crm(f)))
    return { rows, groupable: ['band', 'owner', 'city'],
      chart: drawn({ title: 'Customers by time since the last invoice', kind: 'bar', segmentKey: 'band', valueType: 'count', ...count(rows, 'band') }),
      cols: [{ key: 'customer', label: 'Customer', locked: true }, words('city', 'City'), PEOPLE, { key: 'last', label: 'Last invoice', type: 'date' }, days('days', 'Days since'), days('every', 'Usually buys every (days)'), days('invoices', 'Invoices', { total: true }), { key: 'sales', label: 'Sales so far', type: 'aed', total: true }, { key: 'contacted', label: 'Last contact', type: 'date' }, days('openDeals', 'Open deals', { total: true }), { key: 'phone', label: 'Phone', defaultHidden: true }, words('band', 'Inactive for', { defaultHidden: true })],
      empty: 'Every customer bought in the last 30 days.' }
  },
  rowOpen: r => ({ kind: 'party', type: 'customers', id: r.id }),
}

const retention: ReportDef = {
  id: 'crm-retention', title: 'Customer Retention', short: 'Customer Retention', defaultDays: 180, defaultGroupBy: 'month', noWarehouse: true,
  description: 'Month by month: customers kept from the month before, new, back again, and not kept.',
  method: `A customer is kept when they were invoiced in the month and in the month before. Retention is the customers kept divided by the customers of the month before. New is their first invoice ever; came back means they bought earlier but not in the month before; not kept bought in the month before and not in this one. The current month is not over, so it reads lower. ${MONEY}`,
  filters: ['range', 'branch', 'customer', 'person', 'city'],
  build: ({ idx, f }) => {
    const rows: Row[] = retentionRows(idx, crm(f)).map(r => ({ ...r, _id: r.key }))
    return { rows, groupable: ['month', 'status', 'owner', 'customer', 'city'],
      facts: rs => [{ id: 'rate', label: 'Retention', value: percent(share('kept', 'before')(rs)), note: t('kept from the month before') }],
      chart: drawn({ title: 'Customer months by status', kind: 'bar', segmentKey: 'status', valueType: 'count', ...count(rows, 'status') }),
      cols: [{ key: 'customer', label: 'Customer', locked: true }, { key: 'month', label: 'Month' }, words('status', 'Status'), PEOPLE, words('city', 'City', { defaultHidden: true }), tick('before', 'Bought the month before'), tick('bought', 'Bought'), tick('kept', 'Kept'), rate('Retention %', 'kept', 'before', 'Customers kept divided by the customers of the month before'), { key: 'sales', label: 'Sales', type: 'aed', total: true }],
      empty: 'No sales in these months for the selected filters.' }
  },
  rowOpen: r => ({ kind: 'party', type: 'customers', id: r.id }),
}

const ALL_TIME = 'all'
const person: ReportDef = {
  id: 'crm-people', title: 'Salesperson Performance', short: 'Salesperson Performance', noWarehouse: true,
  description: 'Each salesperson\'s leads, quotations, deals, visits, follow-ups and sales in the period.',
  method: `Leads by the day they were added, quotations by their date, deals by the day they were won or lost, visits and calls by the day they were done, follow-ups by their due date, and sales by invoice and credit note date. The open pipeline is as it stands today. On time is the follow-ups done by their due date divided by those done. Click a figure to see the records behind it. Targets are on Forecast & Targets. ${MONEY}`,
  filters: ['range', 'branch', 'person', 'city'],
  build: ({ idx, f, go }: BuildCtx) => {
    const rows: Row[] = personRows(idx, { ...crm(f), customer: 'all', sku: 'all' }).map(r => ({ ...r, _id: r.owner }))
    const to = (k: string, label: string, report: string, o: Partial<Col> = {}, seg?: Filters['segment']): Col => ({ key: k, label, type: 'num', total: true, ...o,
      render: r => (r[k] == null ? <span className="muted">—</span> : !go || !r[k] ? (o.type === 'aed' ? fmtAED(r[k]) : fmtQty(r[k])) : link(o.type === 'aed' ? fmtAED(r[k]) : fmtQty(r[k]), () => go(report, { from: f.from, to: f.to, customer: ALL_TIME, sku: ALL_TIME, person: r.owner, city: f.city ?? ALL_TIME, segment: seg ?? null }), `${t(label)}: ${r.owner}`)) })
    const segOf = (key: string, value: string, label: string) => ({ key, value, label: `${t(label)}: ${rw(value)}` })
    const part = (a: string, b: string) => ({ type: 'pct' as const, total: true, totalFn: share(a, b) })
    return { rows, groupable: [],
      chart: drawn({ title: 'Sales by salesperson', kind: 'bar', segmentKey: 'owner', valueType: 'aed', data: chartFrom(rows, 'owner', r => r.sales), whole: chartFrom(rows, 'owner', r => r.sales, 500) }),
      cols: [{ ...PEOPLE, locked: true }, to('leads', 'Leads', 'crm-leads'), to('converted', 'Converted', 'crm-leads', {}, segOf('status', 'Converted', 'Status')), { key: 'leadRate', label: 'Lead conversion %', ...part('converted', 'leads') },
        to('quotes', 'Quotations', 'crm-conversion'), { key: 'quoteRate', label: 'Quotation conversion %', ...part('accepted', 'quotes') }, { key: 'quoted', label: 'Quoted value', type: 'aed', total: true, defaultHidden: true }, to('acceptedValue', 'Accepted value', 'crm-conversion', { type: 'aed', defaultHidden: true }),
        { key: 'won', label: 'Deals won', type: 'num', total: true }, { key: 'wonValue', label: 'Value won', type: 'aed', total: true }, to('lost', 'Deals lost', 'crm-lost'), to('pipeline', 'Open pipeline', 'crm-ageing', { type: 'aed' }),
        { key: 'visits', label: 'Visits and meetings', type: 'num', total: true }, { key: 'calls', label: 'Phone calls', type: 'num', total: true }, to('planned', 'Follow-ups due', 'crm-follow-ups'), { key: 'done', label: 'Done', type: 'num', total: true }, { key: 'onTime', label: 'Done on time %', type: 'pct', total: true, totalFn: rs => { const n = total(rs, 'done'); return n ? rs.reduce((s, r) => s + (r.onTime ?? 0) * r.done, 0) / n : NONE } },
        to('overdue', 'Overdue follow-ups', 'crm-follow-ups', {}, segOf('result', 'Overdue', 'Result')), { key: 'sales', label: 'Sales', type: 'aed', total: true }],
      empty: 'No work or sales by salespeople in this period.' }
  },
}

const followUps: ReportDef = {
  id: 'crm-follow-ups', title: 'Follow-up Effectiveness', short: 'Follow-ups', defaultGroupBy: 'owner', noWarehouse: true,
  description: 'Planned calls, visits, meetings, emails and tasks: done on time, late or overdue, and what moved after them.',
  method: 'Activities are counted by their due date; cancelled ones are left out. On time means marked done on or before the due date. Moved forward means the deal moved to another open stage or was won, or the lead was converted, within 14 days after the activity was done. It shows what followed, not what caused it.',
  filters: ['range', 'branch', 'person', 'city'],
  build: ({ idx, f }) => {
    const rows = id(followRows(idx, crm(f)))
    return { rows, groupable: ['owner', 'type', 'result', 'outcome', 'month', 'branch'],
      facts: rs => [{ id: 'done', label: 'Done', value: percent(share('done', 'planned')(rs)), note: tf('{n} of {total} follow-ups', { n: total(rs, 'done'), total: rs.length }) }, { id: 'ontime', label: 'Done on time', value: percent(share('onTime', 'done')(rs)), note: t('of those done') }, { id: 'moved', label: 'Moved forward', value: percent(share('moved', 'done')(rs)), note: t('of those done') }],
      chart: drawn({ title: 'Follow-ups by result', kind: 'bar', segmentKey: 'result', valueType: 'count', ...count(rows, 'result') }),
      cols: [{ key: 'no', label: 'Activity', locked: true }, { key: 'due', label: 'Due', type: 'date' }, { key: 'type', label: 'Type', render: r => t(r.type === 'Call' ? 'Phone call' : r.type) }, { key: 'subject', label: 'Subject' }, { key: 'about', label: 'Related to' }, PEOPLE, { key: 'doneOn', label: 'Done on', type: 'date' }, words('result', 'Result'), tick('done', 'Done'), tick('onTime', 'On time'),
        rate('On time %', 'onTime', 'done', 'Done on time divided by those done'), tick('overdue', 'Overdue follow-ups', { defaultHidden: true }), tick('moved', 'Moved forward'), { key: 'outcome', label: 'Outcome', defaultHidden: true }, { key: 'month', label: 'Month', defaultHidden: true }, words('branch', 'Branch', { defaultHidden: true })],
      empty: 'No follow-ups were due in this period for the selected filters.' }
  },
  rowOpen: r => ({ kind: 'activity-new', id: r.id }),
}

const campaignReturn: ReportDef = {
  id: 'crm-campaign-roi', title: 'Campaign Return (ROI)', short: 'Campaign Return', defaultDays: 365, noWarehouse: true,
  description: 'What each campaign cost, the leads and enquiries it brought in, and the orders that followed.',
  method: `Campaigns that ran at any time in the period, with everything they led to until today. Orders are those made from a quotation or deal that came from one of the campaign's leads or enquiries; each order counts once and cancelled ones are left out. Return is orders won less the amount spent, divided by the amount spent. The cost of the goods sold is not taken off. ${MONEY}`,
  filters: ['range'],
  build: ({ idx, f, go, openCampaign }) => {
    const rows = id(campaignRows(idx, crm(f)))
    const back = (rs: Row[]) => { const s = total(rs, 'spent'); return s ? (total(rs, 'won') - s) / s : NONE }
    return { rows, groupable: ['channel', 'status'],
      facts: rs => [{ id: 'roi', label: 'Return on spend', value: percent(back(rs)) }],
      chart: drawn({ title: 'Orders won by campaign', kind: 'bar', segmentKey: 'name', valueType: 'aed', data: chartFrom(rows, 'name', r => r.won) }),
      cols: [{ key: 'name', label: 'Campaign', locked: true, render: r => (openCampaign ? link(r.name, () => openCampaign(r.id), r.name) : r.name) }, words('channel', 'Channel'), { key: 'start', label: 'Starts', type: 'date' }, { key: 'end', label: 'Ends', type: 'date', defaultHidden: true }, words('status', 'Status'),
        { key: 'budget', label: 'Budget', type: 'aed', total: true, defaultHidden: true }, { key: 'spent', label: 'Spent', type: 'aed', total: true },
        { key: 'leads', label: 'Leads', type: 'num', total: true, render: r => (r.leads && go ? link(fmtQty(r.leads), () => go('crm-leads', { from: '2000-01-01', to: f.to, sku: ALL_TIME, person: ALL_TIME, city: ALL_TIME, segment: { key: 'campaign', value: r.name, label: `${t('Campaign')}: ${r.name}` } }), `${t('Leads')}: ${r.name}`) : fmtQty(r.leads)) },
        { key: 'enquiries', label: 'Enquiries', type: 'num', total: true, render: r => (r.enquiries && openCampaign ? link(fmtQty(r.enquiries), () => openCampaign(r.id), `${t('Enquiries')}: ${r.name}`) : fmtQty(r.enquiries)) },
        { key: 'costEach', label: 'Cost per response', type: 'aed', total: true, totalFn: rs => { const n = total(rs, 'responses'); return n ? total(rs, 'spent') / n : NONE } }, { key: 'converted', label: 'Converted', type: 'num', total: true, defaultHidden: true }, { key: 'quotes', label: 'Quotations', type: 'num', total: true }, { key: 'orders', label: 'Orders', type: 'num', total: true }, { key: 'won', label: 'Orders won', type: 'aed', total: true }, { key: 'roi', label: 'Return %', type: 'pct', total: true, totalFn: back }],
      empty: 'No campaigns ran in this period.' }
  },
}

const customerValue: ReportDef = {
  id: 'crm-customer-value', title: 'Customer Lifetime Value', short: 'Lifetime Value', noWarehouse: true,
  description: 'What each customer has been worth since their first invoice, and their yearly pace.',
  method: `Sales are invoices less credit notes from the first invoice in these books until the as-of date; balances brought in from older books are not sales here. Gross profit takes off the cost of the goods. A year at this pace is the average month since the first invoice times 12: an indication, not a forecast, and rough for a customer of only a month or two. ${MONEY}`,
  filters: ['asOf', 'branch', 'customer', 'sku', 'person', 'city'],
  build: ({ idx, f }) => {
    const rows = id(customerValueRows(idx, crm(f)))
    return { rows, groupable: ['owner', 'city'],
      facts: rs => [{ id: 'avg', label: 'Average per customer', value: fmtAED(rs.length ? total(rs, 'sales') / rs.length : 0) }],
      chart: drawn({ title: 'Sales by customer', kind: 'bar', segmentKey: 'customer', valueType: 'aed', data: chartFrom(rows, 'customer', r => r.sales), whole: chartFrom(rows, 'customer', r => r.sales, 500) }),
      cols: [{ key: 'customer', label: 'Customer', locked: true }, words('city', 'City', { defaultHidden: true }), PEOPLE, { key: 'first', label: 'First invoice', type: 'date' }, { key: 'last', label: 'Last invoice', type: 'date' }, days('months', 'Months as customer'), days('invoices', 'Invoices', { total: true }), { key: 'average', label: 'Average invoice', type: 'aed', total: true, totalFn: rs => { const n = total(rs, 'invoices'); return n ? total(rs, 'sales') / n : 0 } },
        { key: 'sales', label: 'Lifetime sales', type: 'aed', total: true }, { key: 'profit', label: 'Lifetime gross profit', type: 'aed', total: true, title: 'Empty while some of the customer\'s sales are not costed yet' }, { key: 'margin', label: 'Margin %', type: 'pct', total: true, totalFn: rs => { const c = rs.filter(r => r.profit != null), s = total(c, 'sales'); return s ? total(c, 'profit') / s : NONE }, defaultHidden: true }, { key: 'yearly', label: 'A year at this pace', type: 'aed', total: true }],
      costCols: ['profit', 'margin'], empty: 'No sales until this date for the selected filters.' }
  },
  rowOpen: r => ({ kind: 'party', type: 'customers', id: r.id }),
}

const complaints: ReportDef = {
  id: 'crm-complaints', title: 'Complaints and Response', short: 'Complaints', defaultDays: 90, defaultGroupBy: 'category', noWarehouse: true,
  description: 'Complaints that came in during the period, how long they took, whether they were resolved in time and what the customers thought.',
  method: 'Complaints are counted by the day they were recorded; cancelled ones are left out. The time to resolve is counted in hours, without the time spent waiting for the customer. In time means resolved within the time set for its priority. One opened again counts from its last solution.',
  filters: ['range', 'branch', 'customer', 'sku', 'person', 'city'],
  build: ({ idx, f }) => {
    const rows = id(complaintRows(idx, crm(f)))
    return { rows, groupable: ['category', 'owner', 'team', 'customer', 'priority', 'status', 'result', 'item', 'month', 'branch'],
      facts: rs => [{ id: 'intime', label: 'Resolved in time', value: percent(share('onTime', 'done')(rs)), note: t('of those resolved') }, { id: 'late', label: 'Past their time', value: fmtQty(total(rs, 'late')), note: t('still open') }, { id: 'hours', label: 'Average hours to resolve', value: number(average('hours')(rs)) }, { id: 'rating', label: 'Customer rating', value: number(average('rating')(rs)), note: t('out of 5') }],
      chart: drawn({ title: 'Complaints by category', kind: 'bar', segmentKey: 'category', valueType: 'count', ...count(rows, 'category') }),
      cols: [{ key: 'no', label: 'Complaint', locked: true }, { key: 'opened', label: 'Opened', type: 'date' }, { key: 'customer', label: 'Customer' }, { key: 'subject', label: 'Subject' }, words('category', 'Category'), words('priority', 'Priority'), words('owner', 'Handled by'), words('team', 'Team', { defaultHidden: true }), { key: 'item', label: 'Item', defaultHidden: true }, words('status', 'Status'),
        { key: 'resolved', label: 'Resolved on', type: 'date' }, { key: 'hours', label: 'Hours to resolve', type: 'num', total: true, totalFn: average('hours') }, tick('done', 'Resolved', { defaultHidden: true }), tick('onTime', 'In time', { render: r => (r.done ? t(r.onTime ? 'Yes' : 'No') : <span className="muted">—</span>) }), rate('In time %', 'onTime', 'done', 'Resolved in time divided by those resolved'), tick('late', 'Past its time'), tick('escalated', 'Manager told', { defaultHidden: true }), { key: 'reopened', label: 'Opened again', type: 'num', total: true, defaultHidden: true },
        words('result', 'Result'), { key: 'rating', label: 'Rating', type: 'num', total: true, totalFn: average('rating') }, tick('warranty', 'Under warranty', { defaultHidden: true }), { key: 'month', label: 'Month', defaultHidden: true }, words('branch', 'Branch', { defaultHidden: true })],
      empty: 'No complaints in this period for the selected filters.' }
  },
  rowOpen: r => ({ kind: 'ticket', id: r.id }),
}

export const CRM_REPORT_DEFS: ReportDef[] = [leadConversion, sources, funnel, dealAge, lost, quotes, person, followUps, campaignReturn, inactive, retention, customerValue, complaints]
