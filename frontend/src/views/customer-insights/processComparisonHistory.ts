import { get, post } from '@/utils/request'
import { archivePath } from './customerArchive'
import type { ProcessComparisonResult, ProcessKind } from './processComparison'

export type ProcessComparisonSummary = {
  id: string
  createdAt: string
  title: string
  caseCount: number
}

export type SavedProcessComparison = ProcessComparisonSummary & {
  demand: string
  libraryId: string
  knowledgeId: string
  result: ProcessComparisonResult
}

const path = `${archivePath}/process-comparisons`

export async function listProcessComparisons(before?: string) {
  return (await get<{ data: { records: (ProcessComparisonSummary & { excerpt: string })[]; more: boolean } }>(
    before ? `${path}?before=${encodeURIComponent(before)}` : path,
  )).data
}

export async function createProcessComparison(id: string, demand: string, process?: ProcessKind) {
  return (await post<{ data: SavedProcessComparison }>(path, { id, demand, process }, { timeout: 75_000 })).data
}

export async function readProcessComparison(id: string) {
  return (await get<{ data: SavedProcessComparison }>(`${path}/${encodeURIComponent(id)}`)).data
}
