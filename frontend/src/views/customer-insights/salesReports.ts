import * as XLSX from 'xlsx'
import { normalizeCompany, type SemiconLead } from './semiconLeads'

export interface SalesReport {
  id: string
  documentId: string
  sheet: string
  row: number
  company: string
  attendees?: string
  endCustomer: string
  activityDate: string
  reportDate: string
  activity: string
  model: string
  application: string
  purpose: string
  issues: string
  details: string
  conclusion: string
  nextAction: string
}

const columns = {
  company: ['客户名称', '客戶名稱'],
  attendees: ['面会者', '面會者', '客户参会人'],
  endCustomer: ['最终客户', '最終客戶'],
  activityDate: ['開始時間', '开始时间'],
  reportDate: ['汇报日期', '彙報日期'],
  activity: ['营业活动区分', '營業活動區分'],
  model: ['機種', '机种'],
  application: ['用途'],
  purpose: ['目的&背景', '目的与背景', '目的及背景'],
  issues: ['課題', '课题'],
  details: ['打合せ内容', '会议内容'],
  conclusion: ['結論', '结论'],
  nextAction: ['actionitem', '下一步'],
} as const

function reportDate(value: unknown, date1904: boolean) {
  if (typeof value === 'number') {
    const date = XLSX.SSF.parse_date_code(value, { date1904 })
    if (date && date.y > 1900) {
      return [date.y, String(date.m).padStart(2, '0'), String(date.d).padStart(2, '0')].join('-')
    }
  }
  if (typeof value !== 'string') return ''
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|[ T])/.exec(value.trim())
  return match ? [match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-') : ''
}

export function readSalesReports(buffer: ArrayBuffer, documentId: string, includeAttendees = false): SalesReport[] {
  const workbook = XLSX.read(buffer, { type: 'array' })
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904)
  const reports: SalesReport[] = []
  let foundHeader = false

  for (const sheet of workbook.SheetNames) {
    const worksheet = workbook.Sheets[sheet]
    if (!worksheet['!ref']) continue
    const firstRow = XLSX.utils.decode_range(worksheet['!ref']).s.r
    const rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, raw: true, defval: '', blankrows: true })
    const names = (row: unknown[]) => row.map(cell => typeof cell === 'string' ? normalizeCompany(cell) : '')
    const find = (headers: string[], key: keyof typeof columns) =>
      headers.findIndex(header => (columns[key] as readonly string[]).includes(header))
    const headerIndex = rows.findIndex(row => {
      const headers = names(row)
      return find(headers, 'company') !== -1 &&
        (find(headers, 'reportDate') !== -1 || find(headers, 'activity') !== -1)
    })
    if (headerIndex < 0) continue
    foundHeader = true
    const headers = names(rows[headerIndex])
    const indexes = Object.fromEntries(Object.keys(columns).map(key =>
      [key, find(headers, key as keyof typeof columns)],
    )) as Record<keyof typeof columns, number>

    for (let index = headerIndex + 1; index < rows.length; index++) {
      const cells = rows[index]
      const read = (key: keyof typeof columns) => String(cells[indexes[key]] ?? '').trim()
      const company = read('company')
      if (!company || /^(?:客户名称|客戶名稱|合计|总计|小计|Total)$/iu.test(company)) continue
      const row = firstRow + index + 1
      reports.push({
        id: JSON.stringify([documentId, sheet, row]),
        documentId,
        sheet,
        row,
        company,
        ...(includeAttendees && read('attendees') ? { attendees: read('attendees') } : {}),
        endCustomer: read('endCustomer'),
        activityDate: reportDate(cells[indexes.activityDate], date1904),
        reportDate: reportDate(cells[indexes.reportDate], date1904),
        activity: read('activity'),
        model: read('model'),
        application: read('application'),
        purpose: read('purpose'),
        issues: read('issues'),
        details: read('details'),
        conclusion: read('conclusion'),
        nextAction: read('nextAction'),
      })
    }
  }
  if (!foundHeader) throw new Error('营业报告表缺少客户名称或报告字段。')
  return reports
}

export interface InsightCompany {
  key: string
  name: string
  leads: SemiconLead[]
  reports: SalesReport[]
}

export function buildInsightCompanies(leads: SemiconLead[], reports: SalesReport[]): InsightCompany[] {
  const companies = new Map<string, InsightCompany>()
  function getCompany(name: string) {
    const key = normalizeCompany(name)
    let company = companies.get(key)
    if (!company) {
      company = { key, name, leads: [], reports: [] }
      companies.set(key, company)
    }
    return company
  }
  for (const lead of leads) getCompany(lead.company).leads.push(lead)
  for (const report of reports) getCompany(report.company).reports.push(report)
  return [...companies.values()].sort((a, b) =>
    b.leads.length - a.leads.length || b.reports.length - a.reports.length || a.name.localeCompare(b.name))
}
