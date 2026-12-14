import assert from 'node:assert/strict'
import test from 'node:test'
import { attachReportFollowUps, resolveTrendReview } from './trendResolution'
import type { TrendRecord } from './customerTrendModel'
import type { TrendSnapshot, TrendDemand } from '../src/views/customer-insights/demandTrends'

function fixture(row: number, company = '甲光电', report = false) {
  const id = 'doc-' + row
  const record: TrendRecord = {
    source: {
      id,
      documentId: 'doc',
      row,
      company,
      kind: report ? 'report' : 'lead',
      sheet: '一',
      date: '2026-05-01',
    },
    fields: { company, endCustomer: company, details: '溅射设备技术交流', notes: '溅射设备咨询' },
  }
  const demand: TrendDemand = {
    id,
    customerId: null,
    customer: '',
    needsReview: false,
    observations: [
      {
        source: record.source,
        id,
        stage: 'interest',
        customerQuote: '',
        quote: '溅射设备',
        title: '溅射设备',
        products: [],
        applications: [],
        materials: [],
        processes: [],
        pairs: [],
        progress: '',
      },
    ],
  }
  return { record, demand }
}
function resolve(...entries: ReturnType<typeof fixture>[]) {
  const records = entries.map((e) => e.record)
  const snapshot = { demands: entries.map((e) => e.demand) } as TrendSnapshot
  return resolveTrendReview(snapshot, records)
}
test('use an exact customer once, retaining separate tasks and original observations', () => {
  const one = fixture(1),
    two = fixture(2),
    known = fixture(3)
  known.demand.customerId = 'A'
  known.demand.customer = '甲光电'
  const result = resolve(one, two, known)
  assert.deepEqual(
    result.demands.map((d) => d.customerId),
    ['A', 'A', 'A'],
  )
  assert.equal(one.demand.customerId, null)
  assert.equal(result.automatic?.length, 2)
  assert.equal(resolveTrendReview(result, []), result)
})
test('retain indirect leads, mixed purchasing parties, missing rows and ambiguous names', () => {
  const a = fixture(1),
    b = fixture(2, '甲光电', true),
    c = fixture(3, '大学'),
    d = fixture(4, '大学物理学院'),
    e = fixture(5, '乙光电', true)
  a.record.fields.notes = '顧客の顧客が相談'
  b.record.fields.details = '购买方为另一家公司'
  e.record.fields.endCustomer = '丙光电'
  const result = resolve(a, b, c, d, e)
  assert.equal(result.automatic?.length, 1)
  assert.equal(result.demands[2].customerId, null)
  assert.equal(resolveTrendReview({ demands: [a.demand] } as TrendSnapshot, []).demands[0].customerId, null)
})
test('only fold identical same-day reports when the task and customer match', () => {
  const entries = [1, 2, 3, 4].map((i) => fixture(i, '甲光电', true))
  entries[2].record.fields.details = '另一产线'
  entries[3].demand.observations[0].title = '独立任务'
  const r = resolve(...entries)
  assert.equal(r.automatic?.filter((x) => x.action === '重复').length, 1)
  assert.equal(r.demands.length, 3)
})
test('fulfillment in one report must not discard a second independent project', () => {
  const a = fixture(1, '甲光电', true),
    b = fixture(2, '甲光电', true)
  for (const e of [a, b]) {
    e.record.fields.activity = '已受注'
    e.record.fields.purpose = '设备验收及交付'
    e.demand.needsReview = true
    e.demand.customerId = 'A'
    e.demand.customer = '甲光电'
  }
  a.demand.observations[0].quote = '现场确认'
  assert.deepEqual(
    resolve(a, b).demands.map((x) => x.id),
    [b.demand.id],
  )
})

test('a future review conditional on the same validation stays with its primary task', () => {
  const { demand } = fixture(1, '甲光电', true)
  demand.customerId = 'A'
  const o = demand.observations[0]
  o.report = {
    model: 'PVD',
    application: '显示',
    requirements: ['ITO温度要求'],
    validation: ['ITO验证'],
    commercial: [],
    context: [],
    copies: [],
  }
  const follow = structuredClone(demand)
  follow.id = 'follow'
  const f = follow.observations[0]
  f.id = 'step'
  f.report!.requirements = []
  f.quote = '待ITO验证出结果后，可提前参与新线检讨'
  const snapshot = { demands: [demand, follow] } as TrendSnapshot
  const merged = attachReportFollowUps(snapshot)
  assert.equal(merged.demands.length, 1)
  assert.ok(merged.demands[0].observations[0].report?.followUp?.includes(f.quote))
  f.report!.commercial = ['明年采购2台']
  assert.equal(attachReportFollowUps(snapshot).demands.length, 2)
  f.report!.commercial = []
  f.quote = '待AlN验证后参与评估'
  assert.equal(attachReportFollowUps(snapshot).demands.length, 2)
})
