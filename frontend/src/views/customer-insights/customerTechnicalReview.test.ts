import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ArchivedCompany } from './customerArchive'
import { countReviewableDemands, reviewBlocker, reviewContextIssue, reviewJudgment, reviewDemandText, reviewSourceExcerpt, reviewTopics, type ReviewRequirement } from './customerTechnicalReview'

const company: ArchivedCompany = {
  key: 'sample',
  name: '测试客户',
  inputVersion: 'v1',
  reports: [],
  activities: [],
  leads: ['客户关注均匀性，计划讨论 InP 刻蚀。', '另一条线索提出侧壁角度 ≥90°。'].map((notes, index) => ({
    id: `Sheet1:${index + 2}`, company: '测试客户', date: '2026-04-01', sheet: 'Sheet1',
    row: index + 2, products: ['ICP'], field: '', notes, action: '',
  })),
  demands: [{ title: 'InP 均匀性', conditions: ['模型摘要'], question: '', source_ids: ['Sheet1:2'] }],
}

test('a review uses the selected demand’s original records, excluding unrelated metrics and generated summaries', () => {
  const [topic] = reviewTopics(company)
  assert.equal(topic.records.length, 1)
  const source = reviewSourceExcerpt(topic.records[0])
  assert.match(source, /客户关注均匀性/)
  assert.doesNotMatch(source, /90°|模型摘要/)
  assert.equal(reviewDemandText(topic), [topic.title, ...topic.conditions].join('\n'))
  const text = company.leads[0].notes
  assert.equal(reviewDemandText({ company: '', text }), text)
})

function row(label: string, quote: string, evidenceQuote: string, target: string, observed: string): ReviewRequirement {
  const metric = label === '均匀性' ? '刻蚀深度均匀性' : label
  const scope = { metric, material: 'InP', process: 'ICP' }
  const suffix = `。InP ICP ${metric}`
  return {
    label, source_id: 1, quote: quote + suffix, context: { ...scope, measurement: quote.match(/WIW|WTW/)?.[0] },
    evidence: {
      source_id: 2, quote: evidenceQuote + suffix, model: 'NE550', conditions: '验证条件',
      context: { ...scope, measurement: evidenceQuote.match(/WIW|WTW/)?.[0] },
      comparison: { target, observed },
    },
  }
}

test('historical reports recalculate unit conversions and threshold judgments', () => {
  const rate = row('刻蚀速率', 'InP 刻蚀速率 ≥2.0 μm/min', 'NE550 InP 刻蚀速率 1762 nm/min', '≥2.0 μm/min', '1762 nm/min')
  assert.equal(reviewJudgment(rate), '现有实测未达标')
  assert.equal(reviewJudgment({ ...rate, evidence: null, related_source_id: 2 }), '待核对')
  assert.equal(reviewJudgment(row('速率', '速率 ≥2 μm/min', 'NE550 实测 2000 nm/min', '≥2 μm/min', '2000 nm/min')), '已有达标证据')
})

test('a range endpoint, WIW/WTW mismatch or missing threshold remains unresolved', () => {
  assert.equal(reviewJudgment(row('侧壁', '侧壁 ≥90°', 'NE550 实测 70–90°', '≥90°', '90°')), '待验证')
  assert.equal(reviewJudgment(row('侧壁', '侧壁 ≥90°', 'NE550 实测 70°–90°', '≥90°', '70°')), '待验证')
  assert.equal(reviewJudgment(row('侧壁', '侧壁 ≥90°', 'NE550 实测 70 至 90°', '≥90°', '90°')), '待验证')
  assert.equal(reviewJudgment(row('侧壁', '侧壁 ≥90°', 'NE550 实测 90° ± 5°', '≥90°', '90°')), '待验证')
  assert.equal(reviewJudgment(row('侧壁', '侧壁 ≥90°', 'NE550 实测低于 90°', '≥90°', '90°')), '待验证')
  assert.equal(reviewJudgment(row('均匀性', 'WIW ≤2%', 'NE550 WTW ±0.22%', '≤2%', '±0.22%')), '待验证')
  assert.equal(reviewJudgment(row('均匀性', 'WIW ≤2%', 'NE550 WIW ±4.04%', '≤2%', '±4.04%')), '现有实测未达标')
  assert.equal(reviewJudgment(row('均匀性', '片内均匀性 5%', 'NE550 WIW ±3%', '5%', '±3%')), '待验证')
  assert.equal(reviewJudgment({ label: '掩膜', source_id: 1, quote: 'Cr+Ni' }), '缺资料')
})

test('the archive exposes only saved demand entries, including entries awaiting clarification', () => {
  assert.deepEqual(reviewTopics({ ...company, demands: [] }), [])
  const [topic] = reviewTopics({ ...company, demands: [{ ...company.demands[0], source_ids: ['missing'] }] })
  assert.match(reviewBlocker(topic), /关联的线索或营业报告原文/)
})

test('a vague saved scope stays blocked even when the linked report includes another technical matter', () => {
  const archive = {
    ...company,
    leads: [{ ...company.leads[0], notes: '另一个项目的刻蚀深度 ≥70 μm。金属➕酸化物➕DEGASのエッチング。' }],
    demands: [
      { title: '微显示领域金属、氧化物及DEGAS刻蚀', conditions: [], question: '', source_ids: [company.leads[0].id] },
      { title: '蓝宝石刻蚀', conditions: ['刻蚀深度 ≥70 μm'], question: '', source_ids: [company.leads[0].id] },
    ],
  }
  const [vague, specific] = reviewTopics(archive)
  assert.match(reviewBlocker(vague), /可对照的技术指标/)
  assert.equal(reviewBlocker(specific), '')
  assert.equal(reviewDemandText(specific), '蓝宝石刻蚀\n刻蚀深度 ≥70 μm')
  const [unsupported] = reviewTopics({ ...archive, demands: [archive.demands[1]], leads: [
    { ...archive.leads[0], notes: '客户拟安排技术交流。' },
  ] })
  assert.match(reviewBlocker(unsupported), /关联原文里缺少/)
})

test('manual demand preflight rejects a generic interest or vague process direction', () => {
  for (const text of ['金属➕酸化物➕DEGASのエッチング', '想了解刻蚀设备', '预算250万元，项目进度50%']) {
    assert.match(reviewBlocker({ company: '', text }), /需补充/)
  }
  for (const text of ['InP 刻蚀速率 ≥2.0 μm/min', '蓝宝石刻蚀，客户要求均匀性 5%', '刻蚀后侧壁无沉积']) {
    assert.equal(reviewBlocker({ company: '', text }), '')
  }
})

test('the directory counts only saved demands passing the technical review gate', () => {
  const scoped = {
    ...company,
    demands: [
      ...company.demands,
      { title: '侧壁角度 ≥90°', conditions: [], question: '', source_ids: ['Sheet1:3'] },
      { title: '刻蚀深度 ≥70 μm', conditions: [], question: '', source_ids: ['missing'] },
    ],
  }
  assert.equal(countReviewableDemands(scoped), 1)
  assert.equal(countReviewableDemands({ ...scoped, demands: [] }), 0)
})

test('identical numeric labels do not bridge different materials, processes, or metric objects', () => {
  const assessed = row('均匀性', 'WIW ≤2%', 'NE550 WIW ±1%', '≤2%', '±1%')
  assert.equal(reviewJudgment(assessed), '已有达标证据')
  for (const [key, replacement, label] of [
    ['material', 'GaAs', '材料'],
    ['process', 'RIE', '工艺'],
    ['metric', '膜厚均匀性', '指标对象'],
  ] as const) {
    const evidence = assessed.evidence!
    const alternate = {
      ...evidence,
      quote: evidence.quote.replace(evidence.context![key]!, replacement),
      context: { ...evidence.context, [key]: replacement },
    }
    assert.equal(reviewJudgment({ ...assessed, evidence: alternate }), '待验证')
    assert.match(reviewContextIssue({ ...assessed, evidence: alternate }), new RegExp(label))
  }
  assert.equal(reviewJudgment({ ...assessed, context: { ...assessed.context, material: undefined } }), '待验证')
  assert.equal(reviewJudgment({
    ...assessed, context: { ...assessed.context, material: 'Co' },
    evidence: { ...assessed.evidence!, context: { ...assessed.evidence!.context, material: 'CO' } },
  }), '待验证')
})

test('refractive index requires the same material and wavelength for a unitless comparison', () => {
  const scope = { metric: '折射率', material: 'TiO2', substrate: '玻璃', process: '磁控溅射', measurement: '椭偏 633 nm' }
  const demand: ReviewRequirement = {
    source_id: 1, label: '折射率', quote: '玻璃 TiO2 磁控溅射，椭偏 633 nm 折射率 >2.5。', context: scope,
    evidence: {
      source_id: 2, model: 'NE550', quote: 'NE550 玻璃 TiO2 磁控溅射，椭偏 633 nm 折射率 2.6。',
      conditions: '同材料和波长', context: scope, comparison: { target: '>2.5', observed: '2.6' },
    },
  }
  assert.equal(reviewJudgment(demand), '已有达标证据')
  const otherEvidence = { ...demand.evidence!, context: { ...scope, measurement: '椭偏 550 nm' } }
  assert.equal(reviewJudgment({ ...demand, evidence: otherEvidence }), '待验证')
  assert.match(reviewContextIssue({ ...demand, evidence: otherEvidence }), /测量口径/)
  assert.equal(reviewJudgment({ ...demand, context: { ...scope, measurement: '椭偏' } }), '待验证')
})
