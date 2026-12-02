import type { ArchiveFile, ArchiveJob } from './customerArchive'
import type { ResearchMetric } from './researchMetrics'
import { trendLabelKey, type TrendSource } from './demandTrends'

export type ResearchObservation = {
  id: string
  source: TrendSource
  quote: string
  progress: string
}

export type ResearchDemand = {
  id: string
  customerId: string
  customer: string
  title: string
  conditions: string[]
  question: string
  observations: ResearchObservation[]
  metricSourceIds: string[]
  targets: ResearchMetric[]
  latestDate: string
}

export type ResearchIssue = {
  id: string
  title: string
  products: string[]
  metric: string
  material: string
  process: string
  targets: ResearchMetric[]
  demands: ResearchDemand[]
  customerCount: number
  latestDate: string
}

export type ResearchReviewSource = TrendSource & { reasons?: string[] }

export type ResearchSnapshot = {
  id: string
  publishedAt: string
  files: ArchiveFile[]
  issues: ResearchIssue[]
  skippedSources: ResearchReviewSource[]
  reviewSources?: ResearchReviewSource[]
}

export type ResearchState = { snapshot: ResearchSnapshot | null; job: ArchiveJob | null }

export function sharedResearchIssues(issues: ResearchIssue[]) {
  return issues.flatMap(issue => {
    const demands = issue.demands.filter(demand => demand.customerId)
    const customerCount = new Set(demands.map(demand => demand.customerId)).size
    if (customerCount < 2) return []
    return [{
      ...issue, demands, customerCount,
      latestDate: demands.reduce((latest, demand) => demand.latestDate > latest ? demand.latestDate : latest, ''),
      targets: demands.flatMap(demand => demand.targets),
    }]
  })
}

export function researchTargetBreakdown(issue: ResearchIssue) {
  const customers = new Set<string>()
  const conditions = new Set<string>()
  const byTarget = new Map<string, Set<string>>()
  for (const demand of issue.demands) {
    if (!demand.customerId) continue
    for (const target of demand.targets) {
      if (target.value === null) continue
      customers.add(demand.customerId)
      if (target.method && target.conditions) conditions.add(demand.customerId)
      const label = target.operator === 'range'
        ? `${target.value}–${target.upper}${target.unit}`
        : `${target.operator === '=' ? '' : target.operator}${target.value}${target.unit}`
      const matches = byTarget.get(label) ?? new Set<string>()
      matches.add(demand.customerId)
      byTarget.set(label, matches)
    }
  }
  const values = [...byTarget].map(([label, matches]) => ({ label, customers: matches.size }))
    .sort((a, b) => b.customers - a.customers || a.label.localeCompare(b.label, 'zh-CN', { numeric: true }))
  return { quantified: customers.size, documentedMethod: conditions.size, values }
}

export function sharedResearchSignals(issues: ResearchIssue[]) {
  type Citation = { customer: string; source: TrendSource; targets: ResearchMetric[] }
  type Context = { label: string; customers: Map<string, Citation> }
  const signals = new Map<string, { metric: string; customers: Set<string>; contexts: Map<string, Context> }>()
  for (const issue of issues) {
    if (!issue.material || !issue.process || !issue.metric) continue
    const key = trendLabelKey(issue.metric)
    const signal = signals.get(key) ?? { metric: issue.metric, customers: new Set<string>(), contexts: new Map<string, Context>() }
    const contextKey = JSON.stringify([issue.material, issue.process].map(trendLabelKey))
    const context = signal.contexts.get(contextKey) ?? { label: `${issue.material} · ${issue.process}`, customers: new Map<string, Citation>() }
    for (const demand of issue.demands) {
      const observation = demand.observations.find(item => demand.targets.some(target => target.sourceId === item.id)) ??
        demand.observations.find(item => demand.metricSourceIds.includes(item.id))
      if (!demand.customerId || !observation) continue
      signal.customers.add(demand.customerId)
      const targets = demand.targets.filter(target => target.sourceId === observation.id)
      const previous = context.customers.get(demand.customerId)
      if (!previous || (!previous.targets.length && targets.length)) {
        context.customers.set(demand.customerId, { customer: demand.customer, source: observation.source, targets })
      }
    }
    if (context.customers.size) signal.contexts.set(contextKey, context)
    signals.set(key, signal)
  }
  return [...signals.values()].filter(signal => signal.customers.size >= 2 && signal.contexts.size >= 2)
    .map(signal => ({
      metric: signal.metric, customerCount: signal.customers.size,
      contexts: [...signal.contexts.values()].map(context => ({ label: context.label, citations: [...context.customers.values()] })),
    }))
    .sort((a, b) => b.customerCount - a.customerCount || b.contexts.length - a.contexts.length || a.metric.localeCompare(b.metric, 'zh-CN'))
}

export function researchQuery(issue: ResearchIssue) {
  if (issue.metric && (issue.material || issue.process)) {
    const aliases = {
      '片内均匀性': '片内均一性 within-wafer uniformity', '尺寸均匀性': 'CD uniformity', 均匀性: '均一性 uniformity',
      侧壁垂直度: 'sidewall angle verticality', 低损伤: 'low damage plasma', 工艺窗口: 'process window recipe',
    } as Record<string, string>
    return [issue.material, issue.process, issue.metric, aliases[issue.metric]].filter(Boolean).join(' ')
  }
  return issue.title
}

export function researchEvidence(issue: ResearchIssue) {
  const byCustomer = new Map<string, ResearchDemand[]>()
  for (const demand of issue.demands) {
    const demands = byCustomer.get(demand.customerId) ?? []
    demands.push(demand)
    byCustomer.set(demand.customerId, demands)
  }
  const queues = [...byCustomer.values()].map(demands => demands.flatMap(demand => {
    return demand.observations.filter(item => demand.metricSourceIds.includes(item.id)).map(item => ({ demand, item }))
  }))
  const result: (typeof queues)[number] = []
  const seen = new Set<string>()
  for (let index = 0; result.length < 8 && queues.some(queue => index < queue.length); index++) {
    for (const queue of queues) {
      const entry = queue[index]
      if (!entry || seen.has(entry.item.id)) continue
      seen.add(entry.item.id)
      result.push(entry)
      if (result.length === 8) break
    }
  }
  return result
}
