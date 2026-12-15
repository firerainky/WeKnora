import type { AgentReview } from './agentReview'

export type ReviewSignal = {
  reviewId: string; company: string; target: string; readings: string[]
  status: AgentReview['metrics'][number]['status']
}
export type ReviewTopic = {
  material: string; process: string; metric: string
  customers: number; signals: ReviewSignal[]
}
export type ReviewInsights = { topics: ReviewTopic[]; reviewed: number; hidden: number }

export const reviewActions = {
  met: '保留同条件实测依据',
  not_met: '评估工艺改进空间',
  verify: '核对条件并复测',
  conflicting: '复查实验差异',
  no_evidence: '追溯试验资料',
  clarify: '向客户确认要求',
}
