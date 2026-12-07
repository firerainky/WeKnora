import type { Brief, BriefReference } from './customerBrief'
import type { Demand } from './customerDemands'
import type { InsightCompany } from './salesReports'

export const archivePath = '/api/v1/customer-insights/archive'
export const sourceNames = {
  leads: 'SEMICON_2026 线索',
  reports: 'UCH 营业报告',
  meetings: '专家会议',
  capabilities: 'ULVAC设备工艺能力库',
} as const
export const workbookName = 'SEMICON_CHINA_2026_引合案件登録表_20260403110842.xlsx'

export type ArchiveFile = { id: string; digest: string; name: string; type: 'xls' | 'xlsx' }
export type ArchiveActivity = { source_id: string; title: string; summary: string }
export type CustomerOverviewField = {
  id: string
  label: string
  values: { value: string; category?: string; sourceId?: string; quote?: string }[]
}
export const customerProductRelationships = ['询问', '评估', '采购', '使用'] as const
export type CustomerOverviewProduct = {
  category: string
  model: string
  relationship: typeof customerProductRelationships[number]
  sourceId: string
  quote: string
}
export type CustomerOverview = {
  fields: CustomerOverviewField[]
  products: CustomerOverviewProduct[]
}
export type CustomerDirectoryOverview = {
  customerIndustryType?: string
  businessDirection?: string
  followUpStatus: string
}
export type ArchivedCompany = InsightCompany & {
  inputVersion: string
  demands: Demand[]
  activities: ArchiveActivity[]
  directoryOverview?: CustomerDirectoryOverview
}
export type ArchiveSnapshot = {
  id: string
  publishedAt: string
  leadFileId: string
  files: ArchiveFile[]
  companies: ArchivedCompany[]
}
export type ArchiveJob = {
  id: string
  state: 'running' | 'failed' | 'published'
  total: number
  done: number
  error?: string
}
export type ArchiveState = { snapshot: ArchiveSnapshot | null; job: ArchiveJob | null }
export type SavedCustomerBrief = {
  brief: Brief
  references: BriefReference[]
  inputVersion: string
  savedAt: string
  files: ArchiveFile[]
  leadFileId: string
}
