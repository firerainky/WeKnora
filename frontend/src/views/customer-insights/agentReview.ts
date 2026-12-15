import type { KnowledgeReferenceLike } from '@/utils/referenceSources'

export type Citation = { chunk_id: string; quote: string | null; kind: 'text' | 'image' }
export type ReviewValue = { raw: string } & (
  | { kind: 'number'; op: 'gt' | 'gte' | 'lt' | 'lte' | 'eq'; value: number; unit: string }
  | { kind: 'range'; low: number; high: number; low_inclusive: boolean; high_inclusive: boolean; unit: string }
  | { kind: 'plus_minus'; delta: number; center: number | null; unit: string }
  | { kind: 'qualitative'; text: string }
  | { kind: 'unparsed' }
)
type Basis = {
  object: string | null; method: string | null; numerator: string | null; denominator: string | null; conditions: string[]
}
export const metricLabels = {
  met: '满足', not_met: '未满足', verify: '待验证', conflicting: '结果不一', no_evidence: '缺资料', clarify: '需求待确认',
}
export const deviceLabels = {
  demonstrated: '同条件满足', needs_validation: '需验证', gap: '存在差距', insufficient_evidence: '资料不足',
}
type Comparison = {
  id: string; case_id: string; citations: Citation[]; observed: ReviewValue | null; basis: Basis
  evidence_type: 'measurement' | 'specification' | 'expert_opinion' | 'image'
  comparability: 'comparable' | 'unknown' | 'partial' | 'incompatible'
  numeric_relation: 'within' | 'outside' | 'overlap' | 'undetermined' | 'not_applicable'
  reason: string
}
export type AgentReview = {
  schema_version: '0.2'
  title: string
  summary: string
  scopes: { id: string; process: string; material: string | null; conditions: string[]; quote: string }[]
  cases: { id: string; model: string | null; material: string | null; process: string | null; conditions: string[]; citations: Citation[] }[]
  metrics: {
    id: string; scope_id: string; name: string; key: string; original_term: string; quote: string; target: ReviewValue | null
    basis: Basis; comparisons: Comparison[]; status: keyof typeof metricLabels; reason: string
  }[]
  questions: { metric_ids: string[]; text: string }[]
  device_assessments: {
    scope_id: string; model: string; case_ids: string[]; assessment: keyof typeof deviceLabels; summary: string
    joint_case_ids: string[]
    metric_results: { metric_id: string; comparison_ids: string[]; status: keyof typeof metricLabels }[]
  }[]
}

export type AgentResult = {
  evidenceChecks?: Record<string, { object: string; quantity: string }>
  evidenceReasons?: Record<string, string>
  stages?: { name: string; sessionId: string; messageId: string; attempt: number }[]
  background?: { grade: 'C' | 'D'; reason: string; citation: Citation }[]
  notices?: string[]
  report: AgentReview
  references: KnowledgeReferenceLike[]
  sessionId: string
  messageId: string
}
