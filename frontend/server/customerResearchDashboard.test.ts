import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeResearchDashboard } from './customerResearchDashboard'
import { normalizeResearchMetrics, researchCollaborationPassage } from '../src/views/customer-insights/researchDashboard'
import type { TrendRecord } from './customerTrendModel'

const quote = '客户希望片内均匀性小于2%'
const row = (id: string, company: string, date: string, kind: 'report' | 'lead' = 'report'): TrendRecord => ({
  source: { id, company, date, kind, documentId: kind, sheet: 'Sheet1', row: Number(id) + 1 },
  fields: { company, details: quote },
})
const meeting = {
  id: 'meeting', kind: 'meeting' as const, quote: '某大学开展 InP 刻蚀均匀性研究', reference: { knowledge_id: 'document' },
}
const records = [
  row('1', 'A公司', '2026-04-30'), row('2', 'Ａ公司', '2026-04-25', 'lead'),
  row('3', 'B公司', '2026-04-10'), row('4', 'A公司', '2026-01-30'),
  row('5', 'A公司', '2025-10-01'), row('6', 'C公司', ''), row('7', 'D公司', '2027-01-01'),
]
const finding = { title: '验证均匀性', summary: '客户需要核实 InP 刻蚀均匀性', detail: '核对条件后安排样片验证', evidence_ids: ['R1'] }
const validationPlan = { ...finding, action: '核对片内均匀性测量位置后进行样片验证', deliverable: '带测量条件的样片验证记录', constraint: '样片条件仍需与客户核对' }
const extract = (input: unknown, metric = '片内均匀性 < 2%') =>
  (input as { id: number }[]).map(({ id }) => ({ id, items: [{ material: 'InP', process: '刻蚀', metric, quote }] }))

test('places different customer thresholds under the same metric without mixing measurement scopes', () => {
  const evidence = records.slice(0, 3).map(item => ({ id: item.source.id, kind: 'row' as const, source: item.source, quote }))
  const metrics = normalizeResearchMetrics([
    { id: 'a', label: '片内均匀性 < 2%', customers: 1, evidenceIds: ['1', '2'] },
    { id: 'b', label: '片内均一性 ≤ 3%', customers: 1, evidenceIds: ['3'] },
    { id: 'c', label: '片间均匀性 ≤ 3%', customers: 1, evidenceIds: ['3'] },
  ], evidence)
  assert.deepEqual(metrics.map(metric => [metric.label, metric.customers]), [['片内均匀性', 2], ['片间均匀性', 1]])
  assert.deepEqual(metrics[0].targets.map(target => target.label), ['片内均匀性 < 2%', '片内均一性 ≤ 3%'])
})

test('requires a technical passage and independently attributable conference author', () => {
  const source = { ...meeting, reference: { knowledge_filename: '某中心_会议报告.pdf' },
    quote: '某大学参加会议，研究方向为存储器。\n单层PZT溅射工艺，最小厚度0.5μm' }
  assert.equal(researchCollaborationPassage(source, '某中心', 'PZT · 溅射'), '单层PZT溅射工艺，最小厚度0.5μm')
  assert.equal(researchCollaborationPassage(source, '某大学', 'PZT · 溅射'), undefined)
  assert.equal(researchCollaborationPassage(source, '某中心', 'InP · 刻蚀'), undefined)
})

test('uses adjacent 90-day report windows and computes shares from deduplicated customer evidence', async () => {
  const phases: string[] = []
  const result = await analyzeResearchDashboard(records, '2026-12-03', async (_prompt, input, validate) => {
    if (Array.isArray(input)) return validate(extract(input))
    const { evidence, topics } = input as { evidence: { id: string; kind: string }[]; topics: { id: string }[] }
    const reference = evidence.find(item => item.kind === 'meeting')!
    return validate({
      recommendations: [{ ...validationPlan, topic_id: topics[0].id }], brief: [finding],
      collaborations: [{ ...validationPlan, topic_id: topics[0].id, title: '某大学', match_quote: meeting.quote, evidence_ids: ['R1', reference.id] }],
    })
  }, async topics => ({ lookup: 'complete', evidence: [{ ...meeting, topicIds: [topics[0].id] }] }), async work => { phases.push(work.phase!) })

  assert.deepEqual(result.period, {
    start: '2026-01-31', end: '2026-04-30', priorStart: '2025-11-02', priorEnd: '2026-01-30', comparable: true,
  })
  assert.deepEqual(result.counts, { customers: 2, reports: 2, leads: 1, undated: 1, unreviewed: 0 })
  assert.equal(result.topics[0].priorCustomers, 1)
  assert.equal(result.topics[0].growth, 100)
  assert.equal(result.topics[0].metrics[0].customers, 2)
  assert.equal(result.topics[0].metrics[0].evidenceIds.length, 3)
  assert.equal(result.collaborations[0].evidenceIds[1], 'meeting')
  assert.equal(result.collaborations[0].plan?.matchQuote, meeting.quote)
  assert.equal(result.recommendations[0].plan?.deliverable, validationPlan.deliverable)
  assert.deepEqual([...new Set(phases)], ['extracting', 'retrieving', 'synthesizing'])
})

test('rejects invented targets and collaborators', async () => {
  await assert.rejects(analyzeResearchDashboard(records, '2026-12-03',
    async (_prompt, input, validate) => validate(extract(input, '片内均匀性 < 1%')),
    async () => ({ lookup: 'unavailable', evidence: [] }), async () => {},
  ), /均未通过模型引用校验/)

  const result = await analyzeResearchDashboard(records, '2026-12-03', async (_prompt, input, validate) => {
    if (Array.isArray(input)) return validate(extract(input))
    const { evidence, topics } = input as { evidence: { id: string; kind: string }[]; topics: { id: string }[] }
    const reference = evidence.find(item => item.kind === 'meeting')!
    return validate({
      recommendations: [], brief: [finding],
      collaborations: [
        { ...validationPlan, topic_id: topics[0].id, title: '资料中没有的大学', match_quote: meeting.quote, evidence_ids: ['R1', reference.id] },
        { ...validationPlan, topic_id: topics[0].id, title: '某大学', match_quote: '某大学开展', evidence_ids: ['R1', reference.id] },
        { ...validationPlan, topic_id: topics[0].id, title: '某大学', match_quote: meeting.quote, evidence_ids: ['R1', reference.id] },
      ],
    })
  }, async topics => ({ lookup: 'complete', evidence: [{ ...meeting, topicIds: [topics[0].id] }] }), async () => {})

  assert.deepEqual(result.collaborations.map(item => item.title), ['某大学'])
  assert.equal(result.brief.length, 1)
})

test('omits growth when a comparison row fails validation, while retaining current evidence', async () => {
  const result = await analyzeResearchDashboard(records, '2026-12-03', async (_prompt, input, validate) => {
    if (Array.isArray(input)) {
      const failedIndex = input.findIndex(item => item.kind === 'report' && item.fields.company === 'A公司' && input.length > 1)
      const output = extract(input)
      if (failedIndex >= 0) output[failedIndex].items[0].quote = '没有依据的原文'
      if (input.length === 1 && input[0].fields.company === 'A公司') output[0].items[0].quote = '没有依据的原文'
      return validate(output)
    }
    return validate({ recommendations: [], collaborations: [], brief: [finding] })
  }, async () => ({ lookup: 'unavailable', evidence: [] }), async () => {})

  assert.equal(result.counts.unreviewed, 2)
  assert.equal(result.topics[0].growth, null)
  assert.equal(result.topics[0].customers, 2)
})

test('keeps topic results and uses an evidence-backed verification plan when synthesis provides no valid action', async () => {
  const result = await analyzeResearchDashboard(records, '2026-12-03', async (_prompt, input, validate) => {
    if (Array.isArray(input)) return validate(extract(input))
    const { topics } = input as { topics: { id: string }[] }
    return validate({
      recommendations: [{ ...validationPlan, topic_id: topics[0].id, action: '验证客户未写出的目标 < 0.2%' }],
      collaborations: [], brief: [],
    })
  }, async () => ({ lookup: 'unavailable', evidence: [] }), async () => {})
  assert.equal(result.topics[0].customers, 2)
  assert.equal(result.recommendations.length, 1)
  assert.match(result.recommendations[0].id, /^verification-/)
  assert.equal(result.collaborations.length, 0)
  assert.deepEqual(result.brief, result.recommendations)
})
