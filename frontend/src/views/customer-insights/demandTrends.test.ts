import assert from 'node:assert/strict'
import { test } from 'node:test'
import { monthlyDemandTrend, rankTrends, trendCoverage, type TrendDemand, type TrendObservation } from './demandTrends'

function observation(id: string, date: string, kind: 'lead' | 'report', process: string, progress = ''): TrendObservation {
  return { id, source: { id, date, kind, company: 'A', documentId: 'doc', row: 1, sheet: 'sheet' },
    quote: '原文', customerQuote: '', title: '薄膜工艺', stage: 'confirmed', progress, products: [], applications: [],
    materials: [{ name: 'TiN', role: '膜层', status: 'required' }], processes: [{ name: process, role: '', status: 'required' }],
    pairs: [{ material: 'TiN', process }] }
}

const lead = observation('lead', '2026-03-11', 'lead', 'sputtering')
const follow1 = observation('report1', '2026-04-02', 'report', '磁控溅射', '已打样')
const follow2 = observation('report2', '2026-04-15', 'report', '溅射', '已报价')
const skipped = observation('skipped', '2026-06-02', 'report', '刻蚀')
const demand: TrendDemand = { id: 'demand', customerId: 'a', customer: 'A', needsReview: false, observations: [lead, follow1, follow2] }

test('counts the first demand once across sources and counts follow-ups in their own month', () => {
  const coverage = trendCoverage([lead, follow1, follow2, skipped].map(item => item.source), [skipped.source])
  const rows = monthlyDemandTrend([demand], 'report', coverage)
  assert.deepEqual(rows.map(row => [row.month, row.added, row.progressed, row.records, row.skipped]), [
    ['2026-03', 0, 0, 0, 0], ['2026-04', 0, 1, 2, 0], ['2026-05', 0, 0, 0, 0], ['2026-06', 0, 0, 1, 1],
  ])
  assert.equal(monthlyDemandTrend([demand], 'all', coverage)[0].added, 1)
  assert.equal(monthlyDemandTrend([demand], 'all')[0].records, null)
})

test('merges process aliases and specificity at the parent level without double-counting a project', () => {
  const row = rankTrends([demand], 'all', 'pairs')[0]
  assert.equal(row.label, 'TiN × 溅射')
  assert.equal(row.customers.size, 1)
  assert.equal(row.demands.length, 1)
  assert.deepEqual(rankTrends([demand], 'report', 'processes', '2026-03'), [])
})
