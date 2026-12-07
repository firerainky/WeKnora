import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ArchivedCompany } from './customerArchive'
import { parseSolutionDraft, prepareSolution, solutionTopics } from './customerSolution'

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

test('a draft uses the selected demand’s original records, excluding unrelated metrics and generated summaries', () => {
  const [topic] = solutionTopics(company)
  const { request, references } = prepareSolution(company.name, topic, [])
  assert.equal(references.length, 1)
  assert.match(request.sources[0].excerpt, /客户关注均匀性/)
  assert.doesNotMatch(request.sources[0].excerpt, /90°|模型摘要/)
})

test('legacy responses must quote customer and capability originals before being displayed', () => {
  const [topic] = solutionTopics(company)
  const { request } = prepareSolution(company.name, topic, [{ knowledge_id: 'doc', content: 'NE-550 EX 支持 InP 刻蚀。' }])
  const draft = {
    requirements: [{ label: '均匀性', source_id: 1, quote: '客户关注均匀性' }],
    candidates: [{ model: 'NE-550 EX', source_id: 2, quote: 'NE-550 EX 支持 InP 刻蚀。', comparisons: [] }],
    steps: ['确认指标后评估样片测试'],
    questions: ['均匀性的目标值和测量方法是什么？'],
    next_action: '与客户确认均匀性指标。',
  }
  assert.deepEqual(parseSolutionDraft(JSON.stringify(draft), request.sources), draft)
  draft.requirements[0].quote = '均匀性 ≤2%'
  assert.throws(() => parseSolutionDraft(JSON.stringify(draft), request.sources), /requirement citation/)
})
