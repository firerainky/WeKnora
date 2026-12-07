import type { KnowledgeReferenceLike } from '@/utils/referenceSources'
import { archivePath, type ArchiveFile, type ArchiveJob } from './customerArchive'
import type { TrendSource } from './demandTrends'
import { normalizeCompany } from './semiconLeads'

export const researchDashboardPath = `${archivePath}/research-v2`

export type ResearchDashboardEvidence =
  | { id: string; kind: 'row'; source: TrendSource; quote: string }
  | { id: string; kind: 'meeting' | 'capability'; reference: KnowledgeReferenceLike; quote: string }

export type ResearchDashboardMetric = {
  id: string
  label: string
  customers: number
  evidenceIds: string[]
  targets?: { label: string; evidenceIds: string[] }[]
}

const metricNames: [RegExp, string][] = [
  [/(片内|晶圆内|wafer内|\bwiw\b).*均[匀一]|\bwiw\b/i, '片内均匀性'],
  [/(片间|晶圆间|wafer间|\bwtw\b).*均[匀一]|\bwtw\b/i, '片间均匀性'],
  [/(批次间|批间).*均[匀一]/, '批间均匀性'],
  [/均[匀一]|uniformity/i, '均匀性'],
  [/侧壁.*(角度|垂直)|taper angle|sidewall angle/i, '侧壁形貌'],
  [/粗糙|roughness|表面.*平滑|底面.*平滑/i, '表面粗糙度'],
  [/刻蚀速率|蚀刻速率|etch(?:ing)? rate/i, '刻蚀速率'],
  [/沉积速率|成膜速度|deposition rate/i, '沉积速率'],
  [/刻蚀深度|蚀刻深度|etched? depth/i, '刻蚀深度'],
  [/膜厚|薄膜厚度|film thickness/i, '膜厚'],
  [/颗粒|particle/i, '颗粒控制'],
  [/选择比|selectivity/i, '选择比'],
  [/折射率|refractive index/i, '折射率'],
]

export function researchMetricLabel(label: string) {
  return metricNames.find(([pattern]) => pattern.test(label))?.[1] ?? label
}

export function normalizeResearchMetrics(metrics: ResearchDashboardMetric[], evidence: ResearchDashboardEvidence[]) {
  const byId = new Map(evidence.flatMap(item => item.kind === 'row' ? [[item.id, normalizeCompany(item.source.company)] as const] : []))
  const groups = new Map<string, ResearchDashboardMetric & { targets: NonNullable<ResearchDashboardMetric['targets']> }>()
  for (const metric of metrics) {
    const label = metric.targets ? metric.label : researchMetricLabel(metric.label)
    const key = label.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
    const current = groups.get(key) ?? { id: metric.id, label, customers: 0, evidenceIds: [], targets: [] }
    current.evidenceIds = [...new Set([...current.evidenceIds, ...metric.evidenceIds])]
    const customers = new Set(current.evidenceIds.map(id => byId.get(id)).filter(Boolean)).size
    current.customers = customers || Math.max(current.customers, metric.customers)
    for (const target of metric.targets ?? [{ label: metric.label, evidenceIds: metric.evidenceIds }]) {
      const existing = current.targets.find(item => item.label === target.label)
      if (existing) existing.evidenceIds = [...new Set([...existing.evidenceIds, ...target.evidenceIds])]
      else current.targets.push({ ...target })
    }
    groups.set(key, current)
  }
  return [...groups.values()].sort((a, b) => b.customers - a.customers || a.label.localeCompare(b.label, 'zh-CN'))
}

export type ResearchDashboardTopic = {
  id: string
  label: string
  customers: number
  priorCustomers: number
  growth: number | null
  evidenceIds: string[]
  metrics: ResearchDashboardMetric[]
}

export type ResearchDashboardFinding = {
  id: string
  title: string
  summary: string
  detail: string
  evidenceIds: string[]
}

export type ResearchDashboardSnapshot = {
  id: string
  publishedAt: string
  period: { start: string; end: string; priorStart: string; priorEnd: string; comparable: boolean }
  counts: { customers: number; reports: number; leads: number; undated: number; unreviewed: number }
  topics: ResearchDashboardTopic[]
  recommendations: ResearchDashboardFinding[]
  collaborations: ResearchDashboardFinding[]
  brief: ResearchDashboardFinding[]
  files: ArchiveFile[]
  evidence: ResearchDashboardEvidence[]
  lookup: 'complete' | 'unavailable' | 'partial'
}

export type ResearchDashboardPhase = 'loading' | 'extracting' | 'retrieving' | 'synthesizing'
export type ResearchDashboardJob = ArchiveJob & { phase?: ResearchDashboardPhase }
export type ResearchDashboardState = { snapshot: ResearchDashboardSnapshot | null; job: ResearchDashboardJob | null }
