import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ArchiveSnapshot } from '../src/views/customer-insights/customerArchive'
import { archiveReviewInput } from './archiveReviewInput'
import { customerContext } from './reviewSpecialists'
import { reviewTopics, demandRoute, followUpSignals, reviewBlocker } from '../src/views/customer-insights/customerTechnicalReview'

const lead = { id: 'sheet:1', company: '甲', date: '2026-03-22', sheet: '展会', row: 1, field: '', products: [], notes: 'PZT刻蚀后光刻胶剥离残留', action: '' }
const topic = { title: lead.notes, conditions: [], source_ids: ['sheet:1','sheet:2','sheet:1'], question: '如何验证？' }
const snapshot: ArchiveSnapshot = {
  id: 'snap', publishedAt: '', files: [], leadFileId: 'file',
  companies: [{
    key: 'a', name: '甲', inputVersion: 'v1', activities: [], reports: [],
    leads: [lead, { ...lead, id: 'sheet:2', date: '2026-05-01', row: 2, notes: '核对湿法剥离。' },
      { ...lead, id: 'sheet:3', row: 3, notes: '其他项目深度100nm' }],
    demands: [topic, { ...topic, title: 'GaN溅射设备打样及论证', progress: '准备打样', source_ids: ['sheet:3'] }],
  }],
}
const selection = { kind: 'archive' as const, customerKey: 'a', company: '其他', snapshotId: 'snap', inputVersion: 'v1',
  topicKey: 'demand:0', title: topic.title, demand: topic.title + '\n确认湿法', supplement: '确认湿法' }

test('a customer assessment keeps the chosen topic and its source rows in date order', () => {
  const request = archiveReviewInput(snapshot, { ...selection, ...{ customerEvidence: [{ text: '伪造' }] } })
  assert.equal(request.company, '甲')
  assert.deepEqual(request.customerEvidence.map(e => e.row), [2,1])
  assert.ok(request.customerEvidence[0].text.includes('核对湿法'))
  assert.equal(request.demand, selection.demand)
  assert.ok(!JSON.stringify(customerContext(request)).includes('100nm'))
  assert.deepEqual(customerContext({ ...request, kind: 'manual' }), {})
})

test('stale or altered archive selections cannot be attached to a different requirement', () => {
  for (const patch of [{ inputVersion: 'v0' },{ snapshotId: 'new' },{ customerKey: 'b' },{ topicKey: 'demand:1' },
      { topicKey: 'demand:27' },{ demand: '任意内容' },{ supplement: '' }]) {
    assert.throws(() => archiveReviewInput(snapshot, { ...selection, ...patch }))
  }
})

test('a qualitative problem can be reviewed while sample plans and commercial inquiries stay separate', () => {
  const [problem, vague] = reviewTopics(snapshot.companies[0])
  assert.equal(demandRoute(problem), '可评估')
  assert.equal(followUpSignals(problem).multiple, true)
  assert.equal(demandRoute(vague), '待补充')
  assert.equal(followUpSignals(vague).validation, true)
  assert.equal(demandRoute({ ...vague, title: '设备资料咨询' }), '市场关注')
  assert.equal(demandRoute({ ...vague, title: '设备报价与交期' }), '商务跟进')
  assert.ok(reviewBlocker({ ...problem, records: [] }))
  const rate = { ...problem, title: 'AlN基板刻蚀速率提升需求', records: [{ ...problem.records[0], source: { ...lead, notes: 'AlN基板上刻蚀，提升刻蚀速率' }, kind: 'lead' as const }] }
  assert.equal(demandRoute(rate), '可评估')
})
