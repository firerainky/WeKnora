import { test } from 'node:test'
import assert from 'node:assert/strict'
import example from '../../docs/poc/technical-review/example.json' with { type: 'json' }
import { parseAgentReview } from './technicalReviewAgent'

const demand = example.scopes[0].quote
const citations = [...example.cases, ...example.metrics.flatMap(m => m.comparisons)].flatMap(row => row.citations)
const refs = [...new Set(citations.map(c => c.chunk_id))].map(id => ({
  id, knowledge_id: 'file', chunk_type: id.endsWith('image') ? 'image_ocr' : 'text',
  content: citations.filter(c => c.chunk_id === id).map(c => c.quote).join('\n'),
}))
const parse = (report: typeof example) => parseAgentReview(JSON.stringify(report), demand, refs)

test('v0.2 preserves multilingual indicators and native citations without duplicating passages', () => {
  const { report, references } = parse(example)
  assert.deepEqual(report, example)
  assert.equal(references.length, 3)
  assert.ok(references.every(ref => !('content' in ref)))
})
test('rejects unsupported quotes, missing devices and incorrect unit comparisons', () => {
  const report = structuredClone(example)
  report.device_assessments = []
  assert.throws(() => parse(report), /缺少设备/)
  report.device_assessments = example.device_assessments
  const rate = report.metrics[2].comparisons[0]
  rate.numeric_relation = 'within'
  assert.throws(() => parse(report), /数值关系/)
  rate.citations[0].quote = '刻蚀速率 2000 nm/min'
  assert.throws(() => parse(report), /无法核对引用/)
})
test('does not combine passing measurements from separate experiments', () => {
  const report = structuredClone(example)
  const device = report.device_assessments[0]
  report.metrics = report.metrics.slice(3, 5)
  device.metric_results = device.metric_results.slice(3, 5)
  report.cases[0].process = report.scopes[0].process
  report.cases.push({ ...report.cases[0], id: 'C2' })
  device.case_ids.push('C2')
  report.metrics.forEach((metric, index) => {
    metric.comparisons[0].case_id = device.case_ids[index]
    metric.comparisons[0].comparability = 'comparable'
    metric.status = device.metric_results[index].status = 'met'
  })
  report.questions = []
  parse(report)
  device.assessment = 'demonstrated'
  device.joint_case_ids.push('C1')
  assert.throws(() => parse(report), /跨案例/)
})

test('decodes WeKnora inline source tags only for verified chunks', () => {
  const tagged = JSON.stringify(example).replace('"demo-inp-image"', '"<kb doc="figure" chunk_id="demo-inp-image" kb_id="kb" />"')
  assert.deepEqual(parseAgentReview(tagged, demand, refs).report, example)
  assert.throws(() => parseAgentReview(tagged.replace('demo-inp-image', 'unknown'), demand, refs), /无法核对引用/)
})

test('checks converted rates against the original measurement', () => {
  const report = structuredClone(example)
  const rate = report.metrics[2].comparisons[0].observed
  Object.assign(rate, { unit: 'μm/min', value: 1.762 })
  parse(report)
  Object.assign(rate, { value: 1762 })
  assert.throws(() => parse(report), /单位换算/)
})
