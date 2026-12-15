import type { AgentResult } from '../src/views/customer-insights/agentReview'
import type { ReviewInsights, ReviewTopic } from '../src/views/customer-insights/reviewInsights'

export type LinkedReview = {
  id: string; demandId: string; customerId: string; company: string
  agent: AgentResult & { processOnly?: boolean }
}

// Input is newest first. A revoked citation must never resurrect an older result.
export async function reviewInsights(records: LinkedReview[], verify: (agent: AgentResult) => Promise<void>): Promise<ReviewInsights> {
  const seen = new Set<string>()
  const topics = new Map<string, ReviewTopic & { buyers: Set<string> }>()
  let hidden = 0
  let reviewed = 0
  for (const { id, demandId, customerId, company, agent } of records) {
    if (!demandId || !customerId || agent.processOnly || seen.has(demandId)) continue
    seen.add(demandId)
    try {
      await verify(agent)
    } catch {
      hidden++
      continue
    }
    reviewed++
    const { scopes, metrics, cases } = agent.report
    for (const metric of metrics) {
      const scope = scopes.find(s => s.id === metric.scope_id)
      if (!scope) continue
      // Unknown materials must not turn unrelated customers into a common research topic.
      const material = scope.material?.trim() || ''
      const process = scope.process.trim()
      const key = JSON.stringify([material, process, metric.name.trim(), material && process ? '' : id])
      const topic = topics.get(key) ?? { material, process, metric: metric.name, buyers: new Set<string>(), customers: 0, signals: [] }
      topic.buyers.add(customerId)
      const readings = metric.comparisons.flatMap(c => {
        if (c.evidence_type !== 'measurement' || !c.observed?.raw) return []
        const model = cases.find(item => item.id === c.case_id)?.model
        return [[model, c.observed.raw, c.comparability === 'comparable' ? '' : '仅供参考'].filter(Boolean).join(' · ')]
      })
      topic.signals.push({ reviewId: id, company, status: metric.status, target: metric.quote, readings })
      topics.set(key, topic)
    }
  }
  return { reviewed, hidden, topics: [...topics.values()].map(({ buyers, ...topic }) => ({
    ...topic, customers: buyers.size,
  })).sort((a, b) => b.customers - a.customers) }
}
