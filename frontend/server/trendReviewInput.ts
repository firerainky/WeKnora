import { layerRows, inLayer } from '../src/views/customer-insights/demandLayers'
import { applyTrendReview } from '../src/views/customer-insights/trendReview'
import type { TrendSnapshot } from '../src/views/customer-insights/demandTrends'
import type { TrendReviewInput } from '../src/views/customer-insights/technicalReviewHistory'

// Only customer evidence travels to the reviewer. Grades, sales progress and
// generated titles must never become requirements or equipment measurements.
export function trendReviewInput(snapshot: TrendSnapshot | null, snapshotId: string, demandId: string): TrendReviewInput | undefined {
  if (!snapshot || snapshot.id !== snapshotId || !demandId) return
  const resolved = snapshot.automatic ? applyTrendReview(snapshot) : snapshot
  const demands = resolved.demands.filter(d => d.id === demandId)
  if (demands.length !== 1 || demands[0].needsReview || !demands[0].customerId) return
  const rows = inLayer(layerRows({ demands }), 'technical')
    .sort((a, b) => b.item.source.date.localeCompare(a.item.source.date))
  const evidence = rows.map(({ item }) => {
    const { date, sheet, row, kind } = item.source
    const excerpts = item.report?.requirements.length ? [...item.report.requirements] : [item.quote]
    return { date, sheet, row, kind, context: item.report?.validation ?? [], excerpts: excerpts.map(s => s.trim()).filter(Boolean) }
  }).filter(e => e.excerpts.length)
  const demand = [...new Set(evidence.flatMap(e => e.excerpts))].join('\n')
  if (!demand) return
  return {
    kind: 'demand', snapshotId, demandId, company: rows[0].customer, title: demand.slice(0, 80),
    demand, evidence, customerId: demands[0].customerId,
  }
}
