import { countLayer, customers, directions, inLayer, layerRows, purchaseEvidence } from './demandLayers'
import type { TrendSnapshot } from './demandTrends'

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

test('unresolved subjects retain market and technical demand but do not count as customers or purchases', () => {
  const demand: TrendDemand = {
    id: 'one',
    customerId: 'A',
    customer: 'A',
    needsReview: false,
    observations: [
      { ...lead, quote: 'PZT 溅射设备' },
      { ...follow1, quote: '客户要求均匀性≤2%，预算已落实' },
      { ...follow2, quote: '客户要求均匀性≤2%' },
    ],
  }
  const rows = layerRows({
    demands: [demand, { ...demand, needsReview: true }, { ...demand, id: 'other', customerId: null, needsReview: true }],
  } as TrendSnapshot)
  assert.equal(rows.length, 6)
  assert.equal(inLayer(rows, 'market').length, 0)
  assert.equal(inLayer(rows.slice(0, 1), 'market').length, 1)
  assert.equal(inLayer(rows, 'technical').length, 4)
  assert.equal(directions(inLayer(rows, 'technical'), 'processes')[0].count, 2)
  assert.equal(inLayer(rows.slice(3, 4), 'market').length, 1)
  assert.equal(customers(rows.slice(3)), 0)
  assert.equal(customers(inLayer(rows, 'technical')), 1)
  assert.equal(inLayer(rows, 'purchase').length, 1)
  assert.equal(directions(inLayer(rows, 'purchase'), 'processes')[0].count, 1)
})
test('technical targets, speculation and spending figures do not prove procurement', () => {
  for (const quote of [
    '仅调研，计划采购1台',
    '刻蚀深度50um，300万预算',
    '如果预算已落实则计划采购1台',
    '取消正式招标',
    '预算尚未确定',
    '预算申请中',
    '已购入1台',
    '装置1台を追加検討',
  ])
    assert.equal(purchaseEvidence(quote), '', quote)
  for (const quote of ['正式招标', '预算已获批', '确定采购2台', '年内1台の設備を導入することを決定'])
    assert.ok(purchaseEvidence(quote), quote)
})

test('use all project requirements for grading, never supplier figures or other projects for buying intent', () => {
  const observation = {
    ...lead,
    quote: '薄膜方案沟通',
    report: {
      model: 'PVD',
      application: '显示',
      requirements: ['客户要求25-350度可调，并说竞品可以达到。我司低温条件待核。'],
      validation: ['打样'],
      commercial: [],
      context: ['另一条线预算已落实'],
      copies: [],
    },
  }
  const demand = { id: 'a', customer: '甲', customerId: 'A', needsReview: false, observations: [observation] }
  const rows = layerRows({ demands: [demand] })
  assert.equal(rows[0].technical.grade, 'T3')
  assert.equal(inLayer(rows, 'purchase').length, 0)
})

test('validation establishes a concrete task independently of customer attribution', () => {
  const task = '客户使用溶液腐蚀方法，进行注入层的剥离。'
  function row(customerId: string | null, validation: string[]) {
    const item = {
      ...follow1,
      quote: '注入机方案交流',
      report: { model: '注入机', application: '', requirements: [], validation, commercial: [], context: [], copies: [] },
    }
    return layerRows({ demands: [{ id: 'x', customerId, customer: '', needsReview: !customerId, observations: [item] }] })
  }
  const unknown = row(null, [task])
  assert.deepEqual(unknown[0].technical, row('A', [task])[0].technical)
  assert.equal(unknown[0].technical.grade, 'T2')
  assert.equal(unknown[0].technical.quote, task)
  assert.equal(inLayer(unknown, 'technical').length, 1)
  assert.equal(inLayer(unknown, 'market').length, 0)
  assert.equal(customers(unknown), 0)
  for (const text of ['后续讨论打样', '取消设备打样', '收到RFQ后再启动论证', '客户组会后再跟进']) {
    assert.equal(row(null, [text])[0].technical.grade, 'T1')
  }
  for (const text of ['打样结果显示均匀性为2%', '推进GaN溅射设备打样工作', '正在制作试验用遮断板，计划验证']) {
    assert.equal(row(null, [text])[0].technical.grade, 'T2')
  }
})

test('all layers count distinct demands across months and retain multiple purchases for one customer', () => {
  const demand = {
    id: 'a', customerId: 'A', customer: '甲', needsReview: false,
    observations: [
      { ...lead, quote: '溅射设备咨询' },
      { ...follow1, quote: '要求降低膜层应力，预算已落实' },
      { ...follow2, quote: '客户要求均匀性≤2%，价格谈判中' },
      { ...observation('may', '2026-05-02', 'report', '溅射'), quote: '客户要求均匀性≤2%，已下单' },
    ],
  }
  const rows = layerRows({ demands: [demand] })
  assert.equal(countLayer(inLayer(rows, 'market')), 0)
  assert.equal(countLayer(inLayer(rows.slice(0, 1), 'market')), 1)
  for (const layer of ['technical', 'purchase'] as const) {
    assert.equal(countLayer(inLayer(rows.slice(1, 3), layer)), 1)
    assert.equal(countLayer(inLayer(rows.slice(3), layer)), 1)
    assert.equal(countLayer(inLayer(rows, layer)), 1)
  }
  const second = { ...demand, id: 'b', observations: [{ ...follow2, id: 'other', quote: '已下单' }] }
  const purchases = inLayer(layerRows({ demands: [demand, second] }), 'purchase')
  assert.equal(countLayer(purchases), 2)
  assert.equal(customers(purchases), 1)
  assert.equal(directions(purchases, 'processes')[0].count, 2)
})
