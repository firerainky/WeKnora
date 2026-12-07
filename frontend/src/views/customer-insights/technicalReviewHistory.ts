import { get, post } from '@/utils/request'
import { archivePath, type ArchiveSnapshot } from './customerArchive'
import type { ReviewReference, ReviewRequest, TechnicalReview } from './customerTechnicalReview'
import type { EtchingWorkbookCase } from './etchingWorkbookReview'

export type ReviewHistoryInput = {
  kind: ReviewRequest['input_kind']
  customerKey?: string
  company: string
  title: string
  demand: string
}
export type ReviewHistoryOutcome =
  | { status: 'completed'; review: TechnicalReview; references: ReviewReference[]; notice?: string }
  | { status: 'completed'; workbook: EtchingWorkbookCase[] }
  | { status: 'failed'; error: string }
  | { status: 'interrupted' }

export type ReviewArchiveSource = Pick<ArchiveSnapshot, 'files' | 'leadFileId'>
export type ReviewHistorySummary = Omit<ReviewHistoryInput, 'demand'> & {
  id: string
  createdAt: string
  status: 'pending' | ReviewHistoryOutcome['status']
}
export type ReviewHistoryRecord = ReviewHistorySummary & {
  demand: string
  outcome?: ReviewHistoryOutcome
  archiveSource?: ReviewArchiveSource
}
export type ReviewHistoryPage = { records: ReviewHistorySummary[]; more: boolean }

export const reviewHistoryLabels = {
  archive: '客户档案', unrecorded: '手动录入', hypothetical: '设想需求',
  pending: '待完成', completed: '已完成', failed: '生成失败', interrupted: '已中断',
}

const path = `${archivePath}/technical-reviews`
export async function listTechnicalReviews(customer?: string, before?: string) {
  const query = new URLSearchParams()
  if (customer) query.set('customer', customer)
  if (before) query.set('before', before)
  return (await get<{ data: ReviewHistoryPage }>(`${path}?${query}`)).data
}

export async function startTechnicalReview(input: ReviewHistoryInput) {
  return (await post<{ data: ReviewHistorySummary }>(path, input)).data
}

export async function finishTechnicalReview(id: string, outcome: ReviewHistoryOutcome) {
  await post(`${path}/${id}`, outcome)
}

export async function readTechnicalReview(id: string) {
  return (await get<{ data: ReviewHistoryRecord }>(`${path}/${id}`)).data
}
