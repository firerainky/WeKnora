import type { KnowledgeReferenceLike } from '@/utils/referenceSources'
import { archivePath, type ArchiveFile, type ArchiveJob } from './customerArchive'
import type { TrendSource } from './demandTrends'

export const researchDashboardPath = `${archivePath}/research-v2`

export type ResearchDashboardEvidence =
  | { id: string; kind: 'row'; source: TrendSource; quote: string }
  | { id: string; kind: 'meeting' | 'capability'; reference: KnowledgeReferenceLike; quote: string }

export type ResearchDashboardMetric = {
  id: string
  label: string
  customers: number
  evidenceIds: string[]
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
