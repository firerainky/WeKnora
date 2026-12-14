import assert from 'node:assert/strict'
import test from 'node:test'
import { reviewResearchEvidence, selectResearchBrief } from './researchEvidenceReview'

function sample(): Parameters<typeof reviewResearchEvidence>[0] {
  const topics = ['a','b'].map((id, i) => ({ id, label: id, customers: 1, evidenceIds: [id], metrics: [],
    assessment: { reason: '核对条件', status: '待评估' as const, frontier: false, evidenceIds: i ? [id, 'k'] : [id] } }))
  const brief = [{ id: 'brief', title: '不支持的结论', summary: '没有实测', detail: '', evidenceIds: ['b'] }]
  const rows = topics.map(({ id }) => ({ kind: 'row' as const, id, quote: '客户要求 ' + id,
    source: { company: id, date: '', id, documentId: id, kind: 'report' as const, sheet: 'a', row: 2 } }))
  return { topics, brief, collaborations: [], recommendations: [], lookup: 'partial',
    evidence: [...rows, { kind: 'capability', quote: '不同工艺', id: 'k', reference: { knowledge_id: 'doc' } }] }
}

test('withholds unsupported decisions, dependent briefs and unused passages, retaining original customer evidence', async () => {
  const report = sample()
  await reviewResearchEvidence(report, async (_, input, validate) => {
    const { items } = input as { items: { sources: { quote: string }[] }[] }
    assert.deepEqual(items[0].sources.map(x => x.quote), ['客户要求 a'])
    return validate({ supported: [1,3], rejected: [2] })
  }, async () => {})
  assert.equal(report.topics[1].assessment, undefined)
  assert.equal(report.brief.length, 0)
  assert.equal(report.lookup, 'unavailable')
  assert.deepEqual(report.evidence.map(e => e.id), ['a','b'])
})

test('refuses incomplete or contradictory verification coverage', async () => {
  await assert.rejects(reviewResearchEvidence(sample(), async (_, __, validate) =>
    validate({ supported: [1,2], rejected: [2] }), async () => {}), /复核编号/)
})

test('selects only reviewed plans across topics and preserves their original evidence', async () => {
  const report = sample()
  report.recommendations = report.topics.map(t => ({ ...report.brief[0], id: t.id, evidenceIds: t.evidenceIds,
    plan: { topicId: t.id, action: 'action', deliverable: 'deliverable', constraint: 'constraint' } }))
  await selectResearchBrief(report, async (_, __, validate) => validate({ selected: [2,2,1] }))
  assert.deepEqual(report.brief.map(b => b.evidenceIds), [['b'],['a']])
  await assert.rejects(selectResearchBrief(report, async (_, __, validate) => validate({ selected: [3] })), /编号无效/)
})
