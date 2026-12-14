import { test } from 'node:test'
import assert from 'node:assert/strict'
import example from '../../docs/poc/technical-review/example.json' with { type: 'json' }
import { parseAgentReview, splitSearchHit } from './technicalReviewAgent'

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

test('keeps two models separate within one scope and rejects borrowed measurements', () => {
  const report = structuredClone(example)
  const second = structuredClone(report.cases[0])
  second.model = 'NE550EX'
  second.id = 'C2'
  second.citations = [{ chunk_id: 'setup2', kind: 'text', quote: 'NE550EX' }]
  report.cases.push(second)
  const device = structuredClone(report.device_assessments[0])
  device.model = second.model
  device.case_ids = [second.id]
  report.device_assessments.push(device)
  for (const [index, metric] of report.metrics.entries()) {
    if (!metric.comparisons.length) continue
    const copy = structuredClone(metric.comparisons[0])
    copy.id += '-2'
    copy.case_id = second.id
    copy.citations[0].chunk_id = 'results2'
    metric.comparisons.push(copy)
    device.metric_results[index].comparison_ids = [copy.id]
  }
  const sources = [...refs, { id: 'setup2', knowledge_id: 'file2', content: 'NE550EX' },
    { ...refs.find(r => r.id === 'demo-inp-results'), id: 'results2', knowledge_id: 'file2' }]
  const verify = () => parseAgentReview(JSON.stringify(report), demand, sources)
  assert.equal(verify().report.device_assessments.length, 2)
  device.metric_results[0].comparison_ids = report.device_assessments[0].metric_results[0].comparison_ids
  assert.throws(verify, /设备引用/)
  device.metric_results[0].comparison_ids = [report.metrics[0].comparisons[1].id]
  report.metrics[0].comparisons[1].citations[0].chunk_id = 'demo-inp-results'
  assert.throws(verify, /型号与实测/)
})

test('preserves inverse selectivity as reference even with an empty unit', () => {
  const report = structuredClone(example)
  const row = report.metrics[4].comparisons[0]
  Object.assign(row.basis, { numerator: 'PR', denominator: 'InP' })
  Object.assign(row.observed, { unit: '' })
  row.citations[0].quote = '选择比 PR/InP > 10'
  const sources = refs.map(r => ({ ...r, content: r.content.replace('InP/PR', 'PR/InP') }))
  const result = parseAgentReview(JSON.stringify(report), demand, sources).report.metrics[4]
  assert.equal(result.status, 'verify')
  assert.equal(result.comparisons[0].numeric_relation, 'undetermined')
  assert.equal(result.comparisons[0].comparability, 'incompatible')
})

test('accepts PDF trademark notation but does not truncate a model suffix', () => {
  const report = structuredClone(example)
  report.cases[0].model = report.device_assessments[0].model = 'ENTRON-EX W300'
  report.cases[0].citations[0].quote = 'ENTRONTM-EX W300'
  const sources = refs.map(r => ({ ...r, content: r.content.replace('NE550', 'ENTRONTM-EX W300') }))
  const verify = () => parseAgentReview(JSON.stringify(report), demand, sources)
  verify()
  report.cases[0].model = report.device_assessments[0].model = 'ENTRON-EX W30'
  assert.throws(verify, /型号缺少原文/)
})

test('no matching measurements does not introduce unrelated equipment from literature', () => {
  const report = structuredClone(example)
  report.metrics = report.metrics.slice(-2)
  report.questions = []
  const device = report.device_assessments[0]
  device.metric_results = device.metric_results.slice(-2)
  device.assessment = 'insufficient_evidence'
  const result = parseAgentReview(JSON.stringify(report), demand, [])
  assert.equal(result.report.metrics.length, 2)
  assert.deepEqual(result.report.device_assessments, [])
  assert.deepEqual(result.report.cases, [])
  assert.deepEqual(result.references, [])
})

test('questions alone are not an initial review', () => {
  assert.throws(() => parse({ ...example, metrics: [], cases: [], device_assessments: [] }), /技术要求/)
})

test('expanded search context is split into original chunks only from the same file', () => {
  const hit = { id: 'a', knowledge_id: 'doc', knowledge_base_id: 'kb', chunk_type: 'text', content: 'sample\nmeasurement' }
  const original = { ...hit, content: 'sample', chunk_index: 4 }
  const adjacent = { ...hit, id: 'b', content: 'measurement', chunk_index: 5 }
  const passages = splitSearchHit(hit, [adjacent, original, { ...adjacent, id: 'c', knowledge_id: 'other' },
    { ...adjacent, id: 'd', content: 'unrelated' }])
  assert.deepEqual(passages.map(p => [p.id, p.content]), [['a','sample'], ['b','measurement']])
})

test('chamber identifiers without a model do not create a device assessment', () => {
  const report = structuredClone(example)
  Object.assign(report.cases[0], { model: null, conditions: ['F1'] })
  report.device_assessments[0].model = 'F1'
  const parsed = parse(report)
  assert.deepEqual(parsed.report.device_assessments, [])
  assert.equal(parsed.report.metrics.length, 8)
})
