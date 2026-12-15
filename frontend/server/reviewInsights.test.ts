import assert from 'node:assert/strict'
import { test } from 'node:test'
import example from '../../docs/poc/technical-review/example.json' with { type: 'json' }
import { reviewInsights, type LinkedReview } from './reviewInsights'

function record(id: string, customerId = 'a', demandId = id): LinkedReview {
  return {
    id, demandId, customerId, company: customerId,
    agent: { report: structuredClone(example) as LinkedReview['agent']['report'], references: [], sessionId: id, messageId: id },
  }
}

test('aggregate only one verified full report per demand, never count repeated customers twice', async () => {
  const old = record('legacy')
  old.agent.processOnly = true
  const result = await reviewInsights([old, record('new'), record('older', 'a', 'new'), record('other'), record('b','b')], async () => {})
  assert.equal(result.reviewed, 3)
  assert.equal(result.topics[0].customers, 2)
  assert.equal(result.topics[0].signals.length, 3)
  assert.deepEqual(result.topics.flatMap(t => t.signals[0].status).sort(), example.metrics.map(m => m.status).sort())
  assert.ok(result.topics.some(t => t.signals.some(s => s.readings.some(r => r.includes('1762')))))
})
test('revoked evidence hides entire report without falling back to stale data', async () => {
  const result = await reviewInsights([record('new'), record('old','a','new')], async agent => {
    if (agent.sessionId === 'new') throw new Error('revoked')
  })
  assert.deepEqual(result, { hidden: 1, reviewed: 0, topics: [] })
})
test('unknown materials do not imply cross-customer demand', async () => {
  const entries = [record('a'), record('b','b')]
  entries.forEach(r => { r.agent.report.scopes[0].material = null })
  const result = await reviewInsights(entries, async () => {})
  assert.ok(result.topics.every(t => t.customers === 1))
})
