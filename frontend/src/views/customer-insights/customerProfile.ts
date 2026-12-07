import { normalizeCompany, type SemiconLead } from './semiconLeads'
import type { ArchivedCompany } from './customerArchive'
import type { InsightCompany, SalesReport } from './salesReports'

type ActivityFields = {
  id: string
  date: string
  dateLabel: string
  title: string
  products: string[]
  details: string
  outcome: string
  nextAction: string
  endCustomer: string
}

export type CustomerActivity = ActivityFields & (
  | { kind: 'lead'; source: SemiconLead }
  | { kind: 'report'; source: SalesReport }
)

const processLabel = /^(?:(?:(?:magnetron|reactive|rf|dc) )?sputter(?:ing)?|(?:(?:dry|wet|plasma|icp|rie|icp[- ]rie) )?etch(?:ing)?|(?:磁控|反应|射频|直流)?[溅濺]射|(?:干法|乾法|湿法|濕法|等离子|icp ?|rie ?)?(?:刻[蚀蝕]|[蚀蝕]刻)|(?:磁控)?スパッタ(?:リング)?|(?:ドライ|ウェット|プラズマ|icp ?|rie ?)?エッチング)$/i

export function isProcessOnlyProductLabel(value: string) {
  return standaloneProcessLabels(value).length > 0
}

export function standaloneProcessLabels(value: string) {
  const parts = value.normalize('NFKC').split(/\s*(?:[/&+・、]|\band\b)\s*/i).map(part => part.trim().replace(/\s+/g, ' '))
  return parts.every(part => processLabel.test(part)) ? parts : []
}

export function latestCustomerProgress(company: ArchivedCompany) {
  const reportDate = (report: SalesReport) => report.activityDate || report.reportDate
  const report = company.reports.reduce<SalesReport | undefined>((latest, item) =>
    !latest || reportDate(item) > reportDate(latest) ? item : latest, undefined)
  const leadDate = company.leads.reduce((latest, lead) => lead.date > latest ? lead.date : latest, '')
  if (report && reportDate(report) >= leadDate) {
    const summary = company.activities.find(activity => activity.source_id === report.id)?.summary
    return { date: reportDate(report), text: report.conclusion || summary || '收录营业报告' }
  }
  return { date: leadDate, text: company.leads.length ? '展会登记' : '' }
}

export function buildCustomerProfile(company: InsightCompany) {
  const activities: CustomerActivity[] = [
    ...company.leads.map((lead): CustomerActivity => ({
      id: lead.id, kind: 'lead', source: lead, date: lead.date, dateLabel: '线索日期',
      title: '展会线索', products: lead.products, details: lead.notes, outcome: '',
      nextAction: lead.action, endCustomer: '',
    })),
    ...company.reports.map((report): CustomerActivity => ({
      id: report.id, kind: 'report', source: report,
      date: report.activityDate || report.reportDate, dateLabel: report.activityDate ? '活动日期' : '汇报日期',
      title: report.activity || '营业报告', products: [report.model].filter(Boolean),
      details: report.details, outcome: report.conclusion, nextAction: report.nextAction,
      endCustomer: report.endCustomer,
    })),
  ]
  activities.sort((a, b) => b.date.localeCompare(a.date))
  const products = new Map<string, string>()
  const endCustomers = new Map<string, string>()
  for (const activity of activities) {
    for (const product of activity.products) {
      if (!isProcessOnlyProductLabel(product)) products.set(normalizeCompany(product), product)
    }
    const endCustomer = normalizeCompany(activity.endCustomer)
    if (endCustomer && endCustomer !== company.key) endCustomers.set(endCustomer, activity.endCustomer)
  }
  return {
    name: company.name,
    activities,
    products: [...products.values()],
    endCustomers: [...endCustomers.values()],
    latestDatedActivity: activities.find(item => item.date),
  }
}
