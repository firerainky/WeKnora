import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeResearchDashboard as run } from './customerResearchDashboard'
import { normalizeResearchMetrics, researchCollaborationPassage } from '../src/views/customer-insights/researchDashboard'
import { researchAgent } from './researchAgent'
import { sourceNames } from '../src/views/customer-insights/customerArchive'
import type { TrendRecord } from './customerTrendModel'

const quote = '客户希望片内均匀性小于2%'
const row = (id: string, company: string, date: string, kind: 'report' | 'lead' = 'report'): TrendRecord => ({
  source: { id, company, date, kind, documentId: kind, sheet: 'Sheet1', row: Number(id) + 1 },
  fields: { company, details: quote },
})
const meeting = {
  id: 'meeting', kind: 'meeting' as const, quote: '某大学开展 InP 刻蚀均匀性研究', reference: { id: 'meeting', knowledge_id: 'document' },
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

// Supply the extraction and reasoning phases independently, without a live model.
function analyzeResearchDashboard(records: TrendRecord[], ask: Parameters<typeof run>[1],
  lookup: (topics: { id: string }[]) => Promise<{ lookup: string; evidence: (typeof meeting & { topicIds: string[] })[] }>,
  progress: Parameters<typeof run>[3]) {
  return run(records, ask, async (input, prompt) => {
    const { topics, evidence } = input as { topics: { id: string; evidence_ids: string[] }[]; evidence: unknown[] }
    const refs = await lookup(topics)
    const output = await ask(prompt, { topics, evidence: [...evidence, ...refs.evidence] }, value => ({
      ...(value as object), assessments: topics.map(t => ({ topic_id: t.id, reason: '待补材料', evidence_ids: t.evidence_ids.slice(0, 1) })),
    }))
    return { output, evidence: refs.evidence }
  }, progress)
}

test('includes old and undated records in the full analysis and deduplicates customers', async () => {
  const phases: string[] = []
  const result = await analyzeResearchDashboard(records, async (_prompt, input, validate) => {
    if (Array.isArray(input)) return validate(extract(input))
    const { evidence, topics } = input as { evidence: { id: string; kind: string }[]; topics: { id: string }[] }
    const reference = evidence.find(item => item.kind === 'meeting')!
    return validate({
      recommendations: [{ ...validationPlan, topic_id: topics[0].id }], brief: [finding],
      collaborations: [{ ...validationPlan, topic_id: topics[0].id, title: '某大学', match_quote: meeting.quote, evidence_ids: ['R1', reference.id] }],
    })
  }, async topics => ({ lookup: 'complete', evidence: [{ ...meeting, topicIds: [topics[0].id] }] }), async work => { phases.push(work.phase!) })

  assert.deepEqual(result.coverage, { kind: 'all', firstDate: '2025-10-01', lastDate: '2027-01-01' })
  assert.deepEqual(result.counts, { customers: 4, reports: 6, leads: 1, undated: 1, unreviewed: 0 })
  assert.equal(result.topics[0].metrics[0].customers, 4)
  assert.equal(result.topics[0].metrics[0].evidenceIds.length, 7)
  assert.ok(result.evidence.some(item => item.kind === 'row' && item.source.date === '2025-10-01'))
  assert.ok(result.evidence.some(item => item.kind === 'row' && !item.source.date))
  assert.equal(result.collaborations[0].evidenceIds[1], 'meeting')
  assert.equal(result.collaborations[0].plan?.matchQuote, meeting.quote)
  assert.equal(result.recommendations[0].plan?.deliverable, validationPlan.deliverable)
  assert.deepEqual([...new Set(phases)], ['extracting', 'retrieving', 'synthesizing'])
})

test('rejects invented targets and collaborators', async () => {
  await assert.rejects(analyzeResearchDashboard(records,
    async (_prompt, input, validate) => validate(extract(input, '片内均匀性 < 1%')),
    async () => ({ lookup: 'unavailable', evidence: [] }), async () => {},
  ), /均未通过模型引用校验/)

  const result = await analyzeResearchDashboard(records, async (_prompt, input, validate) => {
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

test('keeps accepted historical and undated evidence when individual rows fail validation', async () => {
  const result = await analyzeResearchDashboard(records, async (_prompt, input, validate) => {
    if (Array.isArray(input)) {
      const output = extract(input)
      input.forEach((item, index) => {
        if (item.kind === 'report' && item.fields.company === 'A公司') output[index].items[0].quote = '没有依据的原文'
      })
      return validate(output)
    }
    return validate({ recommendations: [], collaborations: [], brief: [finding] })
  }, async () => ({ lookup: 'unavailable', evidence: [] }), async () => {})

  assert.equal(result.counts.unreviewed, 3)
  assert.equal(result.coverage.firstDate, '2025-10-01')
  assert.equal(result.topics[0].customers, 4)
})

test('keeps topic results without inventing a verification plan when synthesis provides no valid action', async () => {
  const result = await analyzeResearchDashboard(records, async (_prompt, input, validate) => {
    if (Array.isArray(input)) return validate(extract(input))
    const { topics } = input as { topics: { id: string }[] }
    return validate({
      recommendations: [{ ...validationPlan, topic_id: topics[0].id, action: '验证客户未写出的目标 < 0.2%' }],
      collaborations: [], brief: [],
    })
  }, async () => ({ lookup: 'unavailable', evidence: [] }), async () => {})
  assert.equal(result.topics[0].customers, 4)
  assert.equal(result.recommendations.length, 0)
  assert.equal(result.collaborations.length, 0)
  assert.deepEqual(result.brief, result.recommendations)
})

test('considers all single-customer topics and requires capability evidence for a gap', async () => {
  const ask: Parameters<typeof run>[1] = async (_, input, validate) => !Array.isArray(input) ? validate({ aliases: [], priority: [] }) : validate(extract(input).map((r, i) => {
    r.items[0].material = 'M' + i
    return r
  }))
  let attempts = 0
  const result = await run(records, ask, async input => {
    attempts++
    const { topics } = input as { topics: { id: string; evidence_ids: string[] }[] }
    return { evidence: [], output: { recommendations: [], brief: [], collaborations: [],
      assessments: topics.map(t => ({ topic_id: t.id, reason: '核对样片', frontier: true,
        status: attempts === 1 ? '存在差距' : '待评估', evidence_ids: t.evidence_ids })) } }
  }, async () => {})
  assert.equal(attempts, 2)
  assert.equal(result.topics.length, 7)
  assert.ok(result.topics.every(t => t.assessment?.frontier && t.assessment.status === '待评估'))
})

test('uses restricted agent chat and verifies chunk membership, enabled state and exact quotes', async () => {
  const agent = researchAgent([{ name: sourceNames.capabilities, id: 'allowed' }], {
    async json(path, body) {
      if (path.startsWith('/agents?')) return { data: [] }
      if (path === '/models') return { data: ['KnowledgeQA', 'Rerank'].map(type => ({ type, id: type, status: 'active' })) }
      if (path === '/agents') return { data: { ...body, id: 'agent', config: { ...(body as any).config, multi_turn_enabled: true } } }
      if (path.startsWith('/messages/')) {
        const results = ['valid', 'other', 'disabled', 'invalid'].map(chunk_id => ({
          chunk_id, knowledge_id: 'doc', knowledge_base_id: 'allowed',
        }))
        return { data: [{ role: 'assistant', agent_steps: [{ tool_calls: [{ result: { data: { results } } }] }] }] }
      }
      if (path === '/sessions') return { data: { id: 'session' } }
      const id = path.split('/').at(-1)
      return { data: { id, knowledge_id: 'doc', knowledge_base_id: id === 'other' ? 'other' : 'allowed',
        is_enabled: id !== 'disabled', content: id === 'invalid' ? '' : '真实原文' } }
    },
    async chat(path, body) {
      assert.equal(path, '/agent-chat/session')
      assert.deepEqual((body as any).knowledge_base_ids, ['allowed'])
      assert.equal((body as any).agent_enabled, true)
      return '实际原文 <kb doc="技术资料" chunk_id="valid" />'
    },
    async structure(_, input) {
      const { notes, passages } = input as { notes: string; passages: { id: string; quote: string }[] }
      assert.equal(notes, '实际原文 K1')
      assert.deepEqual(passages.map(p => p.quote), ['真实原文'])
      return { assessments: [{ topic_id: 'topic', evidence_ids: ['R1', 'K1'] }] }
    },
  })
  const result = await agent({}, '研判')
  assert.deepEqual(result.evidence.map(e => e.reference.id), ['valid'])
})

test('accepts a comparison only when both excerpts are supported by the linked sources', async () => {
  const ask: Parameters<typeof run>[1] = async (_, input, validate) => validate(extract(input))
  let attempts = 0
  const result = await run(records, ask, async input => {
    attempts++
    const { topics: [t] } = input as { topics: { id: string }[] }
    const measured = '实测片内均匀性3%'
    return { evidence: [{ kind: 'capability', id: 'proof', topicIds: [t.id], quote: measured, reference: { id: 'chunk' } }],
      output: { recommendations: [], brief: [], collaborations: [], assessments: [{
        topic_id: t.id, reason: '需进一步验证', status: '存在差距', evidence_ids: ['R1', 'chunk'],
        comparison: { target: quote, measured: attempts === 1 ? '实测片内均匀性4%' : measured, conditions: '相同样片与测量方法' },
      }] } }
  }, async () => {})
  assert.equal(attempts, 2)
  assert.equal(result.topics[0].assessment?.comparison?.measured, '实测片内均匀性3%')
  assert.equal(result.topics[0].assessment?.evidenceIds[1], 'proof')
})

test('merges equivalent process names before recounting customers and keeps device-only specifications', async () => {
  const sample = records.slice(0, 3).map(r => ({ ...r, fields: { ...r.fields, application: 'Mask Bank' } }))
  const result = await run(sample, async (_prompt, input, validate) => {
    if (Array.isArray(input)) return validate(extract(input).map((r, i) => {
      r.items[0].material = i === 2 ? '' : 'PZT'
      r.items[0].process = ['溅射', 'Sputter', ''][i]
      return r
    }))
    const { catalog } = input as { catalog: { id: number; label: string }[] }
    const id = (label: string) => catalog.find(c => c.label === label)!.id
    return validate({ aliases: [[id('PZT · Sputter'), id('PZT · 溅射')]], priority: [id('PZT · 溅射')] })
  }, async input => {
    const { topics } = input as { topics: { id: string; evidence_ids: string[] }[] }
    return { evidence: [], output: { recommendations: [], brief: [], collaborations: [], assessments:
      topics.map(t => ({ topic_id: t.id, reason: '核对条件', evidence_ids: t.evidence_ids })) } }
  }, async () => {})
  assert.deepEqual(result.topics.map(t => [t.label,t.customers,t.evidenceIds.length]), [['PZT · 溅射',1,2],['Mask Bank',1,1]])
})

test('retries only unsupported topics without losing valid decisions or retaining cross-topic briefs', async () => {
  const sample = [records[0], records[2]]
  let calls = 0
  const result = await run(sample, async (_, input, validate) => {
    if (!Array.isArray(input)) return validate({ aliases: [], priority: [] })
    const output = extract(input)
    output[1].items[0].material = 'Si'
    return validate(output)
  }, async (input, prompt) => {
    const { topics: [one,two] } = input as { topics: { id: string; evidence_ids: string[] }[] }
    calls++
    const assessments = [{ topic_id: two.id, reason: '错误引用', evidence_ids: one.evidence_ids }]
    if (calls === 1) assessments.push({ topic_id: one.id, reason: '引用通过', evidence_ids: one.evidence_ids })
    else assert.ok(prompt.includes(two.id))
    return { evidence: [], output: { recommendations: [], collaborations: [], assessments,
      brief: [{ ...finding, evidence_ids: ['R1','R2'] }] } }
  }, async () => {})
  assert.equal(calls, 2)
  assert.equal(result.topics.length, 2)
  assert.equal(result.topics[0].assessment?.reason, '引用通过')
  assert.equal(result.topics[1].assessment, undefined)
  assert.equal(result.brief.length, 0)
})
