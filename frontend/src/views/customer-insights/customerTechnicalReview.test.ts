import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ArchivedCompany } from './customerArchive'
import { countReviewableDemands, decodeTechnicalReviewOutput, parseTechnicalReview, prepareReview, reviewBlocker, reviewContextIssue, reviewJudgment, reviewModelInput, reviewSearchQuery, reviewTopics, type ReviewRequirement } from './customerTechnicalReview'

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
  const { request, references } = prepareReview(topic, [])
  assert.equal(references.length, 1)
  assert.match(request.sources[0].excerpt, /客户关注均匀性/)
  assert.doesNotMatch(request.sources[0].excerpt, /90°|模型摘要/)
})

test('manual hypotheticals are labeled and archived searches use the saved demand scope', () => {
  const [topic] = reviewTopics(company)
  const manual = { kind: 'hypothetical', company: '', text: company.leads[0].notes } as const
  const { request, references } = prepareReview(manual, [])
  assert.equal(request.input_kind, 'hypothetical')
  assert.equal(request.sources[0].kind, 'manual')
  assert.equal(references[0].kind, 'manual')
  assert.equal(reviewSearchQuery(manual), manual.text)
  assert.equal(reviewSearchQuery(topic), topic.title)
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

test('review uses grounded citations and recalculates unit conversions and threshold judgments', () => {
  const rate = row('刻蚀速率', 'InP 刻蚀速率 ≥2.0 μm/min', 'NE550 InP 刻蚀速率 1762 nm/min', '≥2.0 μm/min', '1762 nm/min')
  const { request } = prepareReview({ kind: 'unrecorded', company: '', text: rate.quote },
    [{ knowledge_id: 'doc', content: rate.evidence!.quote }])
  const value = { requirements: [rate], questions: [] }
  const review = parseTechnicalReview(value, request.sources)
  assert.equal(reviewJudgment(review.requirements[0]), '现有实测未达标')
  assert.equal(reviewJudgment(row('速率', '速率 ≥2 μm/min', 'NE550 实测 2000 nm/min', '≥2 μm/min', '2000 nm/min')), '已有达标证据')
  rate.evidence!.quote = 'NE550 实测 2000 nm/min'
  const partial = parseTechnicalReview(value, request.sources)
  assert.equal(partial.requirements[0].evidence, null)
  assert.equal(partial.requirements[0].related_source_id, 2)
  assert.equal(reviewJudgment(partial.requirements[0]), '待核对')
  assert.equal(partial.needs_clarification, true)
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

test('a capability RFQ cannot become a customer requirement or clarification question', () => {
  const lead = '金属➕酸化物➕DEGASのエッチング'
  const rfq = 'Temperature Uniformly Range<=20℃ TC wafer，17 points'
  const { request } = prepareReview(
    { kind: 'unrecorded', company: '', text: lead },
    [{ knowledge_id: 'doc', content: rfq }],
  )
  const input = reviewModelInput(request)
  assert.deepEqual(input.requirement_sources.map(source => source.id), [1])
  assert.deepEqual(input.capability_sources.map(source => source.id), [2])
  const mixed = parseTechnicalReview({
    requirements: [
      { label: '微显示刻蚀', source_id: 1, quote: lead, evidence: null },
      { label: 'Degas 温度均匀性', source_id: 2, quote: rfq, evidence: null },
    ],
    questions: ['Degas 温度是不是 ≤20℃？'],
  }, request.sources)
  assert.equal(mixed.needs_clarification, true)
  assert.deepEqual(mixed.requirements.map(item => item.quote), [lead])
  assert.equal(mixed.questions.length, 2)
  assert.doesNotMatch(mixed.questions.join(' '), /20℃/)
})

test('a review can request clarification when there are no grounded requirements', () => {
  const review = parseTechnicalReview({ requirements: [], questions: [] }, [])
  assert.equal(review.needs_clarification, true)
  assert.equal(review.questions.length, 2)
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
  assert.equal(reviewSearchQuery(specific), '蓝宝石刻蚀 刻蚀深度 ≥70 μm')
  const [unsupported] = reviewTopics({ ...archive, demands: [archive.demands[1]], leads: [
    { ...archive.leads[0], notes: '客户拟安排技术交流。' },
  ] })
  assert.match(reviewBlocker(unsupported), /关联原文里缺少/)
})

test('manual demand preflight rejects a generic interest or vague process direction', () => {
  for (const text of ['金属➕酸化物➕DEGASのエッチング', '想了解刻蚀设备', '预算250万元，项目进度50%']) {
    assert.match(reviewBlocker({ kind: 'hypothetical', company: '', text }), /需补充/)
  }
  for (const text of ['InP 刻蚀速率 ≥2.0 μm/min', '蓝宝石刻蚀，客户要求均匀性 5%', '刻蚀后侧壁无沉积']) {
    assert.equal(reviewBlocker({ kind: 'hypothetical', company: '', text }), '')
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

test('context cannot borrow from another quote or extract Si out of SiO2', () => {
  const quote = 'SiO2 膜厚均匀性要求 ≤2%'
  const { request } = prepareReview({ kind: 'unrecorded', company: '', text: quote }, [])
  const result = parseTechnicalReview({
    requirements: [{ source_id: 1, label: '膜厚均匀性', quote, context: { material: 'Si', process: '溅射', metric: '膜厚均匀性' } }],
    questions: [],
  }, request.sources)
  assert.deepEqual(result.requirements[0].context, { metric: '膜厚均匀性' })
  assert.equal(result.needs_clarification, true)
})

test('a compatibility response truncated after the requirements retains only verifiable customer rows', () => {
  const text = '客户关注InP光电子器件ICP刻蚀工艺。重点需求：侧壁垂直度≥90°、片内均一性≤2%、刻蚀速率≥2.0 μm/min。'
  const { request } = prepareReview({ kind: 'unrecorded', company: '', text }, [
    { knowledge_id: 'original', content: '材料 InP，机台 NE550；实测刻蚀速率 1762 nm/min。' },
  ])
  const quotes = ['侧壁垂直度≥90°', '片内均一性≤2%', '刻蚀速率≥2.0 μm/min']
  const rows = quotes.map(quote => ({ source_id: 1, label: quote, quote, evidence: {
    source_id: 2, model: 'NE550', conditions: '摘录', quote: '材料 InP...NE550...1762 nm/min',
  } }))
  const partial = `{"requirements":${JSON.stringify(rows)},"questions":["未完`
  const result = parseTechnicalReview(decodeTechnicalReviewOutput(partial), request.sources)
  assert.equal(result.partial_response, true)
  assert.deepEqual(result.requirements.map(row => row.quote), quotes)
  assert.ok(result.requirements.every(row => row.evidence === null && row.related_source_id === 2))
  assert.doesNotMatch(result.questions.join(' '), /未完|1762/)
})

test('a truncated requirement never becomes a recovered row', () => {
  const complete = { source_id: 1, label: '侧壁', quote: '侧壁≥90°（记号 ] }）' }
  const output = `{"requirements":[${JSON.stringify(complete)},{"source_id":2,"quote":"不完整`
  const recovered = decodeTechnicalReviewOutput(output)
  assert.deepEqual(recovered, { requirements: [complete], questions: [], needs_clarification: true, partial_response: true })
  assert.throws(() => decodeTechnicalReviewOutput('{"requirements":[{"quote":"不完整'))
})

test('only retrieved capability IDs may survive a failed citation as a reference', () => {
  const { request } = prepareReview({ kind: 'hypothetical', company: '', text: '侧壁≥90°' }, [
    { knowledge_id: 'reference', content: 'NE550 侧壁：70～90˚' },
  ])
  const parse = (source_id: number) => parseTechnicalReview({
    requirements: [{
      label: '侧壁', source_id: 1, quote: '侧壁≥90°',
      evidence: { source_id, quote: 'SideWall Angle: 70～90˚', model: 'NE550', conditions: '未经核对' },
    }],
    questions: [],
  }, request.sources).requirements[0]

  assert.equal(parse(2).related_source_id, 2)
  assert.equal(reviewJudgment(parse(2)), '待核对')
  assert.equal(parse(1).related_source_id, undefined)
  assert.equal(parse(99).related_source_id, undefined)
  assert.equal(reviewJudgment(parse(99)), '缺资料')
})
