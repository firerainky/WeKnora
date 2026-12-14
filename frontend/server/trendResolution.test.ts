import { applyTrendReview } from '../src/views/customer-insights/trendReview'
import { pendingReview } from '../src/views/customer-insights/demandTrends'
import { customers, inLayer, layerRows } from '../src/views/customer-insights/demandLayers'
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

function disputed(row: number, company: string, issue: string, report = false) {
  const e = fixture(row, company, report)
  const o = e.demand.observations[0]
  o.parties = { subject: company, unit: '', contact: '王工', buyer: '', evidence: '', issue }
  e.demand.needsReview = true
  e.demand.reviewReason = issue
  if (report)
    o.report = {
      requirements: [],
      context: [],
      validation: [],
      commercial: [],
      copies: [],
      model: '',
      application: '',
    }
  return e
}

test('use registration without converting joint inquiries or purchasing intermediaries into customers', () => {
  const a = disputed(1, '甲所', '主体不明'),
    b = disputed(2, '甲厂/乙厂', '主体不明'),
    c = disputed(3, '渠道商', '代询'),
    d = disputed(4, '甲大学', '买方未具名', true)
  a.demand.observations[0].parties!.subject = ''
  d.demand.observations[0].report!.commercial = ['预算已落实']
  const result = resolve(a, b, c, d)
  assert.equal(result.demands.filter(pendingReview).length, 0)
  assert.deepEqual(
    result.demands.map((x) => x.attribution),
    ['登记客户', '联合登记', '代询单位', '需求单位'],
  )
  assert.equal(result.demands[0].customer, '甲所')
  const rows = layerRows(result)
  assert.equal(customers(rows), 2)
  assert.equal(inLayer(rows, 'purchase').length, 0)
  assert.equal(applyTrendReview(result), result)
  assert.equal(a.demand.needsReview, true)
})
test('keep explicit conflicts and unverifiable records pending; separate market background from actual projects', () => {
  const a = disputed(1, '甲公司', '归属冲突'),
    b = disputed(2, '甲大学', '主体不明', true),
    c = disputed(3, '甲大学', '主体不明', true)
  for (const e of [b, c]) {
    const o = e.demand.observations[0]
    o.quote = '产业基地动态，需长期跟进需求变化'
    o.parties!.subject = ''
  }
  c.demand.observations[0].report!.requirements = ['明确需要刻蚀机']
  const result = resolve(a, b, c)
  assert.equal(result.automatic?.length, 1)
  assert.equal(result.automatic?.[0].demand.id, b.demand.id)
  assert.deepEqual(
    result.demands.filter(pendingReview).map((d) => d.id),
    [a.demand.id, c.demand.id],
  )
  assert.ok(resolveTrendReview({ demands: [b.demand] } as TrendSnapshot, []).demands.some(pendingReview))
})

function related(row: number, material: string, size: string, report = false) {
  const e = disputed(row, '甲厂', '', report)
  e.demand.customer = '甲厂'
  e.demand.customerId = 'a'
  const o = e.demand.observations[0]
  o.materials = [{ name: material, status: 'required', role: '膜层' }]
  o.processes = [{ name: '溅射', status: 'required', role: '' }]
  o.products = ['薄膜设备']
  o.quote = material + ' ' + size + '设备'
  return e
}
test('merge a unique size and process match, retain both observations, never infer from customer alone', () => {
  const known = related(1, 'AlN', '8英寸')
  known.demand.needsReview = false
  const a = related(2, 'AlN', '8inch'),
    b = related(3, 'AlN', '12inch'),
    c = related(4, 'TiN', '8inch')
  const result = resolve(known, a, b, c)
  assert.equal(result.demands[0].observations.length, 2)
  assert.equal(result.demands.filter(pendingReview).length, 2)
  assert.equal(result.demands[1].comparisonId, known.demand.id)
  assert.equal(known.demand.observations.length, 1)
  const another = related(5, 'AlN', '8寸')
  another.demand.needsReview = false
  assert.equal(resolve(known, another, a).demands.filter(pendingReview).length, 1)
})
test('split different materials in one inquiry and join a later explicit project restart', () => {
  const known = related(1, 'AlN', '8英寸')
  known.demand.needsReview = false
  const a = related(1, 'TiN', '8英寸'),
    b = related(3, 'AlN', '', true)
  a.demand.id = 'other'
  a.demand.observations[0].id = 'other'
  b.demand.observations[0].report!.context = ['客户AlN项目已重启']
  const result = resolve(known, a, b)
  assert.equal(result.demands.length, 2)
  assert.equal(result.demands[0].observations.length, 2)
  assert.equal(result.demands.filter(pendingReview).length, 0)
})
