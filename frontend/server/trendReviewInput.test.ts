import { test } from 'node:test'
import assert from 'node:assert/strict'
import { trendReviewInput } from './trendReviewInput'
import type { TrendSnapshot } from '../src/views/customer-insights/demandTrends'

const quote = 'InP 刻蚀速率要求 ≥2 μm/min'
const item = {
  quote, title: '模型生成的标题', source: { date: '2026-01-01', sheet: '展会', row: 2, kind: 'lead' },
}
const demand = { id: 'd', customer: 'A', customerId: 'a', needsReview: false, observations: [
  item, { ...item, report: { commercial: ['采购计划'], validation: ['实测 10 nm/min'], requirements: [quote] } },
  { ...item, quote: '预算落实' },
] }
const snapshot = { id: 'v', demands: [demand] } as unknown as TrendSnapshot

test('trend handoff deduplicates requirements but preserves sources and separates validation from targets', () => {
  const draft = trendReviewInput(snapshot, 'v', 'd')!
  assert.equal(draft.demand, quote)
  assert.equal(draft.evidence.length, 2)
  assert.deepEqual(draft.evidence[1].context, ['实测 10 nm/min'])
  assert.equal(draft.company, 'A')
})
test('no handoff for stale, ambiguous or unrelated records', () => {
  assert.equal(trendReviewInput(snapshot, 'new', 'd'), undefined)
  assert.equal(trendReviewInput(snapshot, 'v', 'x'), undefined)
  const [d] = snapshot.demands
  for (const demands of [[d, d], [{ ...d, customerId: null }], [{ ...d, needsReview: true }]]) {
    assert.equal(trendReviewInput({ ...snapshot, demands }, 'v', 'd'), undefined)
  }
})
