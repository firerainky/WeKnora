import type { ArchiveFile, ArchiveJob } from './customerArchive'

export const productCategories = ['薄膜沉积设备', '刻蚀与等离子处理设备', '离子注入设备', '真空热处理设备', '真空泵及排气系统', '真空测量与检漏设备', '真空组件及配套系统'] as const
export const applicationCategories = ['晶圆前道', '先进封装', '功率半导体', '射频与光电子', 'MEMS 与传感器', '显示与光学', '新能源', '科研与中试', '通用工业'] as const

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
export type TrendObservation = {
  id: string
  source: TrendSource
  quote: string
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
  needsReview: boolean
  observations: TrendObservation[]
}

export type TrendSnapshot = {
  id: string
  publishedAt: string
  files: ArchiveFile[]
  leadCustomers: number
  leadRows: number
  reportRows: number
  skippedSources?: TrendSource[]
  demands: TrendDemand[]
}

export type TrendState = { snapshot: TrendSnapshot | null; job: ArchiveJob | null }

export function trendLabelKey(name: string) {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

export type TrendFilter = 'all' | TrendSource['kind']
export type TrendDimension = 'products' | 'applications' | 'materials' | 'processes' | 'pairs'
export const trendDimensions: { key: TrendDimension; title: string }[] = [
  { key: 'products', title: '热门产品' }, { key: 'applications', title: '应用领域' },
  { key: 'materials', title: '热门材料' }, { key: 'processes', title: '热门工艺' },
  { key: 'pairs', title: '材料 × 工艺' },
]

export function firstTrendDate(demand: TrendDemand) {
  return demand.observations.filter(item => item.stage === 'confirmed' && item.source.date)
    .map(item => item.source.date).sort()[0] ?? ''
}

export function demandStatus(demand: TrendDemand, source: TrendFilter) {
  const observations = demand.observations.filter(item => source === 'all' || item.source.kind === source)
  if (!observations.length) return 'hidden'
  if (demand.needsReview || !demand.customerId) return 'review'
  return observations.some(item => item.stage === 'confirmed') ? 'confirmed' : 'interest'
}

function observationLabels(item: TrendObservation, dimension: TrendDimension) {
  switch (dimension) {
    case 'products': return item.products
    case 'applications': return item.applications
    case 'materials': return item.materials.filter(label => label.status === 'required').map(label => label.name)
    case 'processes': return item.processes.filter(label => label.status === 'required').map(label => label.name)
    case 'pairs': return item.pairs.filter(pair =>
      item.materials.some(label => label.status === 'required' && label.name === pair.material) &&
      item.processes.some(label => label.status === 'required' && label.name === pair.process),
    ).map(pair => `${pair.material} × ${pair.process}`)
  }
}

export function firstTrendLabelDate(demand: TrendDemand, dimension: TrendDimension, key: string) {
  if (key === '未分类') return firstTrendDate(demand)
  return demand.observations.filter(item => item.stage === 'confirmed' && item.source.date &&
    observationLabels(item, dimension).some(label => trendLabelKey(label) === key)).map(item => item.source.date).sort()[0] ?? ''
}

export function rankTrends(demands: TrendDemand[], source: TrendFilter, dimension: TrendDimension) {
  const groups = new Map<string, { key: string; label: string; demands: TrendDemand[]; customers: Set<string> }>()
  for (const demand of demands) {
    const observations = demand.observations.filter(item => item.stage === 'confirmed' && (source === 'all' || item.source.kind === source))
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
