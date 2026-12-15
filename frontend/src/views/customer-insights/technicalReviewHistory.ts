import type { AgentResult } from './agentReview'
import { get, getDown, post } from '@/utils/request'
import { archivePath, type ArchiveSnapshot } from './customerArchive'
import type { ReviewReference, TechnicalReview } from './customerTechnicalReview'
import type { EtchingWorkbookCase } from './etchingWorkbookReview'
import type { ProcessKind } from './processComparison'
import type { ReviewHistoricalMeasurements } from './reviewHistoricalMeasurements'

type ReviewSubject = {
  company: string
  title: string
  demand: string
}
export type TrendReviewInput = ReviewSubject & {
  kind: 'demand'; snapshotId: string; demandId: string; customerId: string
  evidence: { date: string; sheet: string; row: number; kind: 'lead' | 'report'; context: string[]; excerpts: string[] }[]
  customerKey?: never; process?: never
}
export type ReviewHistoryInput = TrendReviewInput | ReviewSubject & (
  | { kind: 'archive'; customerKey: string; snapshotId: string; inputVersion: string; topicKey: string; supplement: string; process?: never }
  | { kind: 'manual'; customerKey?: never; process?: ProcessKind }
)
export type ReviewHistoryOutcome =
  | { status: 'completed'; agent: AgentResult; review?: never; workbook?: never; references?: never; notice?: never }
  | { status: 'completed' | 'partial'; review: TechnicalReview; references: ReviewReference[]; workbook?: EtchingWorkbookCase[]; notice?: string }
  | { status: 'completed' | 'partial'; workbook: EtchingWorkbookCase[]; review?: never; references?: never; notice?: string }
  | { status: 'failed'; error: string }
  | { status: 'interrupted' }

export type ReviewArchiveSource = Pick<ArchiveSnapshot, 'files' | 'leadFileId'>
export type ReviewHistorySummary = Omit<ReviewSubject, 'demand'> & {
  kind: ReviewHistoryInput['kind']
  legacyProcess?: boolean
  customerKey: string | null
  id: string
  createdAt: string
  status: 'pending' | ReviewHistoryOutcome['status']
}
export type ReviewHistoryRecord = ReviewHistorySummary & {
  demand: string
  process: ProcessKind | null
  outcome: ReviewHistoryOutcome | null
  supplement?: string
  customerEvidence?: import('./customerTechnicalReview').CustomerEvidence
  linkedDemand?: string
  linkedSnapshot?: string
  archiveSource: ReviewArchiveSource | null
  workbookSaved: boolean
}
export type ReviewHistoryPage = { records: ReviewHistorySummary[]; more: boolean }

export const reviewHistoryLabels = {
  archive: '客户档案', demand: '需求分析', manual: '手动录入',
  pending: '待完成', completed: '已完成', partial: '部分完成', failed: '生成失败', interrupted: '已中断',
}

const path = `${archivePath}/technical-reviews`
export async function loadTrendReviewInput(snapshot: string, demand: string) {
  const query = new URLSearchParams({ snapshot, demand })
  return (await get<{ data: TrendReviewInput }>(archivePath + '/trends/review-input?' + query)).data
}

export type TopicReview = Pick<ReviewHistorySummary, 'id' | 'status' | 'createdAt'> & {
  customerKey: string; topicKey: string; inputVersion: string
}
export async function listTopicReviews(snapshotId: string) {
  const query = new URLSearchParams({ archiveSnapshot: snapshotId })
  return (await get<{ data: TopicReview[] }>(`${path}?${query}`)).data
}

export async function listTechnicalReviews(customer?: string, before?: string) {
  const query = new URLSearchParams()
  if (customer) query.set('customer', customer)
  if (before) query.set('before', before)
  return (await get<{ data: ReviewHistoryPage }>(`${path}?${query}`)).data
}

export async function startTechnicalReview(input: ReviewHistoryInput, signal?: AbortSignal) {
  return (await post<{ data: ReviewHistorySummary }>(path, input, { signal, timeout: 125_000 })).data
}

export async function finishTechnicalReview(id: string, outcome: ReviewHistoryOutcome) {
  await post(`${path}/${id}`, outcome)
}

export async function readTechnicalReview(id: string) {
  return (await get<{ data: ReviewHistoryRecord }>(`${path}/${id}`)).data
}

export async function loadTechnicalReviewMeasurements(id: string, signal: AbortSignal) {
  return (await post<{ data: ReviewHistoricalMeasurements }>(
    `${path}/${id}/historical-measurements`, {}, { timeout: 110_000, signal },
  )).data
}

export function readTechnicalReviewWorkbook(id: string) {
  return getDown(`${path}/${id}/workbook`)
}

export async function runAgentReview(id: string, signal: AbortSignal) {
  return (await post<{ data: ReviewHistoryOutcome }>(
    `${path}/${id}/agent`, {}, { timeout: 480_000, signal },
  )).data
}
