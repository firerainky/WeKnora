import type { ArchiveSnapshot } from '../src/views/customer-insights/customerArchive'
import type { ReviewHistoryInput } from '../src/views/customer-insights/technicalReviewHistory'
import { reviewTopics, reviewDemandText, topicEvidence } from '../src/views/customer-insights/customerTechnicalReview'
import { RequestError } from './insightsClient'

type Selection = Extract<ReviewHistoryInput, {kind: 'archive'}>

// A positional topic key only has meaning within this published company version.
export function archiveReviewInput(snapshot: ArchiveSnapshot | null, selection: Selection) {
  const company = snapshot?.companies.find(c => c.key === selection.customerKey)
  if (!snapshot || !company || snapshot.id !== selection.snapshotId || company.inputVersion !== selection.inputVersion)
    throw new RequestError(409, '客户档案已更新，请重新选择需求。')
  const topic = reviewTopics(company).find(t => t.key === selection.topicKey)
  if (!topic || typeof selection.supplement !== 'string') throw new RequestError(400, '请从档案选择需求。')
  const supplement = selection.supplement.trim()
  const demand = [reviewDemandText(topic), supplement].filter(Boolean).join('\n')
  if (demand !== selection.demand || selection.title !== topic.title || demand.length > 30000)
    throw new RequestError(409, '需求内容已变化，请重新选择。')
  const customerEvidence = topicEvidence(topic)
  if (!customerEvidence.length) throw new RequestError(422, '该需求缺少可追溯的客户原文。')
  return {
    kind: 'archive' as const, snapshotId: snapshot.id, customerKey: company.key, inputVersion: company.inputVersion,
    company: company.name, topicKey: topic.key, title: topic.title, demand, supplement, customerEvidence,
  }
}
