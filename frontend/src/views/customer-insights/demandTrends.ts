import type { ArchiveFile, ArchiveJob } from './customerArchive'

export type TrendSource = {
  id: string
  documentId: string
  kind: 'lead' | 'report'
  company: string
  sheet: string
  row: number
  date: string
}

export type TrendLabel = { name: string; role: string; status: 'required' | 'option' }
export type TrendParties = {
  subject: string
  unit: string
  contact: string
  buyer: string
  evidence: string
  issue: string
}

export type TrendObservation = {
  parties?: TrendParties
  id: string
  source: TrendSource
  quote: string
  report?: {
    model: string
    application: string
    requirements: string[]
    validation: string[]
    commercial: string[]
    context: string[]
    copies: TrendSource[]
    followUp?: string[]
  }
  customerQuote: string
  title: string
  progress: string
  stage: 'confirmed' | 'interest'
  products: string[]
  applications: string[]
  materials: TrendLabel[]
  processes: TrendLabel[]
  pairs: { material: string; process: string }[]
}

export type TrendDemand = {
  id: string
  customerId: string | null
  customer: string
  reviewReason?: string
  comparisonId?: string
  attribution?: '登记客户' | '联合登记' | '代询单位' | '登记线索' | '需求单位' | '市场动态'
  needsReview: boolean
  observations: TrendObservation[]
}

export type TrendSnapshot = {
  reviewPolicy?: number
  id: string
  publishedAt: string
  files: ArchiveFile[]
  leadCustomers: number
  leadRows: number
  reportRows: number
  skippedSources?: TrendSource[]
  coverage?: TrendCoverage[]
  processMentions?: TrendProcessMention[]
  demands: TrendDemand[]
  automatic?: { demand: TrendDemand; action: '归属' | '分流' | '重复' | '关联'; reason: string }[]
}

export type TrendCoverage = { month: string; lead: number; report: number; skippedLead: number; skippedReport: number }
export type TrendProcessMention = { source: TrendSource; processes: string[] }

export function trendCoverage(sources: TrendSource[], skipped: TrendSource[]): TrendCoverage[] {
  const months = new Map<string, TrendCoverage>()
  const skippedIds = new Set(skipped.map(row => row.id))
  for (const { date, kind, id } of sources) {
    if (!date) continue
    const month = date.slice(0, 7)
    const count = months.get(month) ?? { month, lead: 0, report: 0, skippedLead: 0, skippedReport: 0 }
    count[kind]++
    if (skippedIds.has(id)) count[kind === 'lead' ? 'skippedLead' : 'skippedReport']++
    months.set(month, count)
  }
  return [...months.values()].sort((a, b) => a.month.localeCompare(b.month))
}

export type TrendState = { reviews?: Record<string, string>; snapshot: TrendSnapshot | null; job: ArchiveJob | null }

export function trendLabelKey(name: string) {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

export type TrendFilter = 'all' | TrendSource['kind']
export type TrendDimension = 'products' | 'applications' | 'materials' | 'processes' | 'pairs'
export const trendDimensions: { key: TrendDimension; title: string }[] = [
  { key: 'products', title: '产品线' }, { key: 'applications', title: '应用领域' },
  { key: 'materials', title: '需求材料' }, { key: 'processes', title: '需求工艺' },
  { key: 'pairs', title: '材料 × 工艺' },
]

const processFamilies: Record<string, string> = {
  sputter: '溅射', sputtering: '溅射', 濺射: '溅射', 'スパッタ': '溅射', 'スパッタリング': '溅射',
  磁控溅射: '溅射', 'magnetron sputtering': '溅射',
  etch: '刻蚀', etching: '刻蚀', 蚀刻: '刻蚀', 刻蝕: '刻蚀', 蝕刻: '刻蚀', 'エッチング': '刻蚀',
  'icp刻蚀': '刻蚀', 'rie刻蚀': '刻蚀', 'icp etching': '刻蚀', 'rie etching': '刻蚀',
  干法刻蚀: '刻蚀', 湿法刻蚀: '刻蚀', 'dry etching': '刻蚀', 'wet etching': '刻蚀',
}

export function processFamily(name: string) {
  const key = trendLabelKey(name)
  const alias = [key, key.replace(/\s+/g, '')].find(value => Object.hasOwn(processFamilies, value))
  return alias ? processFamilies[alias] : name
}

export function trendObservations(demand: TrendDemand, source: TrendFilter, month = '') {
  return demand.observations.filter(item => (source === 'all' || item.source.kind === source) &&
    (!month || item.source.date.slice(0, 7) === month))
}

export function trendActivity(demand: TrendDemand, source: TrendFilter, month: string, first = firstTrendDate(demand)) {
  const confirmed = trendObservations(demand, source, month).filter(item => item.stage === 'confirmed')
  if (!confirmed.length || demand.needsReview || !demand.customerId) return undefined
  if (month && confirmed.some(item => item.source.date === first)) return 'new'
  if (first && confirmed.some(item => item.source.date > first && !!item.progress.trim())) return 'progress'
}

export function monthlyDemandTrend(demands: TrendDemand[], source: TrendFilter, coverage?: TrendCoverage[]) {
  const observed = demands.flatMap(demand => trendObservations(demand, source).map(item => item.source.date.slice(0, 7))).filter(Boolean)
  const coverageByMonth = new Map(coverage?.map(item => [item.month, item]))
  const months = [...new Set([...observed, ...coverageByMonth.keys()])].sort()
  if (!months.length) return []
  const result = []
  const date = new Date(`${months.at(-1)}-01T00:00:00Z`)
  const firstDates = new Map(demands.map(demand => [demand.id, firstTrendDate(demand)]))
  while (date.toISOString().slice(0, 7) >= months[0] && result.length < 24) {
    const month = date.toISOString().slice(0, 7)
    const active = demands.map(demand => trendActivity(demand, source, month, firstDates.get(demand.id)))
    const rows = coverageByMonth.get(month)
    const records = !coverage ? null : rows ? (source === 'report' ? 0 : rows.lead) + (source === 'lead' ? 0 : rows.report) : 0
    const skipped = rows ? (source === 'report' ? 0 : rows.skippedLead) + (source === 'lead' ? 0 : rows.skippedReport) : 0
    result.push({ month, added: active.filter(value => value === 'new').length, progressed: active.filter(value => value === 'progress').length,
      records, skipped, leads: rows?.lead ?? 0, reports: rows?.report ?? 0 })
    date.setUTCMonth(date.getUTCMonth() - 1)
  }
  return result.reverse()
}

export function firstTrendDate(demand: TrendDemand) {
  return demand.observations.filter(item => item.stage === 'confirmed' && item.source.date)
    .map(item => item.source.date).sort()[0] ?? ''
}

export function pendingReview(demand: TrendDemand) {
  return demand.needsReview || (!demand.customerId && !demand.attribution)
}

export function demandStatus(demand: TrendDemand, source: TrendFilter) {
  const observations = demand.observations.filter(item => source === 'all' || item.source.kind === source)
  if (!observations.length) return 'hidden'
  if (pendingReview(demand)) return 'review'
  return observations.some(item => item.stage === 'confirmed') ? 'confirmed' : 'interest'
}

export function observationLabels(item: TrendObservation, dimension: TrendDimension) {
  switch (dimension) {
    case 'products': return item.products
    case 'applications': return item.applications
    case 'materials': return item.materials.filter(label => label.status === 'required').map(label => label.name)
    case 'processes': return item.processes.filter(label => label.status === 'required').map(label => processFamily(label.name))
    case 'pairs': return item.pairs.filter(pair =>
      item.materials.some(label => label.status === 'required' && label.name === pair.material) &&
      item.processes.some(label => label.status === 'required' && label.name === pair.process),
    ).map(pair => `${pair.material} × ${processFamily(pair.process)}`)
  }
}

export function firstTrendLabelDate(demand: TrendDemand, dimension: TrendDimension, key: string, source: TrendFilter = 'all') {
  return trendObservations(demand, source).filter(item => item.stage === 'confirmed' && item.source.date &&
    (key === '未分类' || observationLabels(item, dimension).some(label => trendLabelKey(label) === key)))
    .map(item => item.source.date).sort()[0] ?? ''
}

export function rankTrends(demands: TrendDemand[], source: TrendFilter, dimension: TrendDimension, month = '') {
  const groups = new Map<string, { key: string; label: string; demands: TrendDemand[]; customers: Set<string> }>()
  for (const demand of demands) {
    const observations = trendObservations(demand, source, month).filter(item => item.stage === 'confirmed')
    if (!observations.length) continue
    const labels = observations.flatMap(item => observationLabels(item, dimension))
    if (!labels.length && (dimension === 'products' || dimension === 'applications')) labels.push('未分类')
    for (const [key, label] of new Map(labels.map(label => [trendLabelKey(label), label]))) {
      const entry = groups.get(key) ?? { key, label, demands: [], customers: new Set<string>() }
      entry.demands.push(demand)
      if (demand.customerId) entry.customers.add(demand.customerId)
      groups.set(key, entry)
    }
  }
  return [...groups.values()].sort((a, b) => b.customers.size - a.customers.size ||
    b.demands.length - a.demands.length || a.label.localeCompare(b.label, 'zh-CN'))
}
