import type { KnowledgeReferenceLike } from '@/utils/referenceSources'
import { archivePath, type ArchiveFile, type ArchiveJob } from './customerArchive'
import type { TrendSource } from './demandTrends'
import { normalizeCompany } from './semiconLeads'

export const researchDashboardPath = `${archivePath}/research-v2`

export type ResearchDashboardEvidence =
  | { id: string; kind: 'row'; source: TrendSource; quote: string }
  | { id: string; kind: 'meeting' | 'capability'; reference: KnowledgeReferenceLike; quote: string; topicIds?: string[] }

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
  evidenceIds: string[]
  metrics: ResearchDashboardMetric[]
  assessment?: {
    status: '待评估' | '存在差距' | '已有验证'
    comparison?: { target: string; measured: string; conditions: string }
    frontier: boolean
    reason: string
    evidenceIds: string[]
  }
}

export type ResearchDashboardFinding = {
  id: string
  title: string
  summary: string
  detail: string
  evidenceIds: string[]
  plan?: { topicId: string; action: string; deliverable: string; constraint: string; matchQuote?: string }
}

const searchText = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
const topicAliases: Record<string, string[]> = {
  刻蚀: ['蚀刻', '刻蝕', 'etch', 'エッチング'], 溅射: ['sputter', 'スパッタ'], 成膜: ['沉积', 'deposition'],
  inp: ['磷化铟', '磷化銦', 'indium phosphide'], sic: ['碳化硅', 'silicon carbide'], 蓝宝石: ['sapphire', 'サファイア'],
}

export function researchCollaborationPassage(evidence: ResearchDashboardEvidence, title: string, topic: string, proposed?: string) {
  if (evidence.kind !== 'meeting' || title.trim().length < 2) return undefined
  const chunks = proposed ? [proposed] : evidence.quote.split(/[\n。]+/).map(value => value.trim())
  const meta = [evidence.reference.knowledge_title, evidence.reference.knowledge_filename].filter(Boolean).join(' ')
  const attributed = searchText(meta).includes(searchText(title))
  return chunks.find(quote => quote.length <= 420 && searchText(evidence.quote).includes(searchText(quote)) &&
    !/^!?\[.*\]\(/.test(quote.trim()) && (attributed || searchText(quote).includes(searchText(title))) &&
    topic.split(' · ').every(part => [part, ...(Object.hasOwn(topicAliases, searchText(part)) ? topicAliases[searchText(part)] : [])]
      .some(term => {
        if (/^[a-z][a-z0-9]+$/i.test(term) && !['etch', 'sputter'].includes(term.toLowerCase())) {
          return new RegExp(`(?<![a-z0-9])${term}(?![a-z0-9])`, 'i').test(quote.normalize('NFKC'))
        }
        return searchText(quote).includes(searchText(term))
      })))
}

export function archivedResearchCollaborations(snapshot: ResearchDashboardSnapshot, topics: ResearchDashboardTopic[]): ResearchDashboardFinding[] {
  return snapshot.collaborations.flatMap(item => {
    for (const topic of topics) {
      const customerIds = item.evidenceIds.filter(id => topic.evidenceIds.includes(id))
      if (!customerIds.length || topic.customers < 2 || !topic.metrics.length) continue
      for (const source of snapshot.evidence.filter(source => item.evidenceIds.includes(source.id))) {
        const matchQuote = researchCollaborationPassage(source, item.title, topic.label)
        if (!matchQuote) continue
        return [{ ...item, summary: `${item.title}的会议资料记载了${topic.label}相关工艺，可与当前客户需求逐项对照。`,
          detail: '', evidenceIds: [...customerIds, source.id],
          plan: { topicId: topic.id, matchQuote,
            action: `从客户原文选定一个${topic.label}验证问题，与会议资料中的工艺条件对照，明确样片、测量方法和双方可提供的依据。`,
            deliverable: '一页联合验证提纲，列出样片、对照条件、测量方法和双方待确认事项。',
            constraint: '会议记录用于筛选候选方向，合作意向、设备条件及验收要求需另行确认。',
          },
        }]
      }
    }
    return []
  })
}

export function researchVerificationPlans(topics: ResearchDashboardTopic[]): ResearchDashboardFinding[] {
  return topics.filter(topic => topic.customers > 1 && topic.metrics.length && topic.evidenceIds.length)
    .slice(0, 3).map(topic => {
      const shared = topic.metrics.filter(metric => metric.customers > 1)
      const concrete = topic.metrics.filter(metric => metric.label.length <= 22 && metric.targets?.some(target => /\d|均匀|侧壁|粗糙|膜厚|折射|损伤/.test(target.label)))
      const metrics = (shared.length ? shared : concrete.length ? concrete : topic.metrics).slice(0, 2)
      const names = metrics.map(metric => metric.label).join('、')
      return {
        id: `verification-${topic.id}`, title: `核对${topic.label}的验证条件`,
        summary: `全量资料中有 ${topic.customers} 家客户涉及该主题，先核对${names}的客户口径。`,
        detail: '', evidenceIds: [...new Set(metrics.flatMap(metric => metric.evidenceIds))].slice(0, 8),
        plan: {
          topicId: topic.id,
          action: `从客户原文逐项记录${names}的样片、测量方法和验收条件，再与可用工艺资料对照。`,
          deliverable: '按客户列出目标、测量条件和待补证据的验证清单。',
          constraint: shared.length ? '共性指标下的目标可能不同，验收值按客户分别保留。' : '客户关注点分别记录，先确认哪些指标可以共用验证条件。',
        },
      }
    })
}

export type ResearchDashboardSnapshot = {
  id: string
  publishedAt: string
  coverage?: { kind: 'all'; firstDate: string | null; lastDate: string | null }
  counts: { customers: number; reports: number; leads: number; undated: number; unreviewed: number }
  topics: ResearchDashboardTopic[]
  recommendations: ResearchDashboardFinding[]
  collaborations: ResearchDashboardFinding[]
  brief: ResearchDashboardFinding[]
  files: ArchiveFile[]
  evidence: ResearchDashboardEvidence[]
  lookup: 'complete' | 'unavailable' | 'partial'
  findingsVersion?: number
}

export type ResearchDashboardPhase = 'loading' | 'extracting' | 'retrieving' | 'synthesizing' | 'reviewing'
export type ResearchDashboardJob = ArchiveJob & { phase?: ResearchDashboardPhase }
export type ResearchDashboardState = { snapshot: ResearchDashboardSnapshot | null; job: ResearchDashboardJob | null; analysisScope?: 'all' }
