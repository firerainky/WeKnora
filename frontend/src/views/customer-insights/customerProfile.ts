import { normalizeCompany, type SemiconLead } from './semiconLeads'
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
    for (const product of activity.products) products.set(normalizeCompany(product), product)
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
