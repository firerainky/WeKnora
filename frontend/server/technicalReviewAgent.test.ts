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

test('same process, same model family, opposite measured outcomes remain separate in one source', () => {
  // Synthetic measurements, deliberately sharing a document and a model prefix.
  const report = structuredClone(example)
  const metric = report.metrics[2]
  report.metrics = [metric]
  report.questions = []
  metric.status = 'conflicting'
  const first = metric.comparisons[0]
  const template = report.device_assessments[0]
  const setup = report.cases[0]
  const sources = [{ id: 'both', knowledge_id: 'sheet', content: '' }]
  const data = [
    { model: 'NE550', rate: 1762, status: 'not_met', assessment: 'gap' },
    { model: 'NE550EX', rate: 2050, status: 'met', assessment: 'demonstrated' },
  ]
  report.cases = []
  report.device_assessments = []
  metric.comparisons = []
  for (const { model, rate, status, assessment } of data) {
    const quote = model + ' InP ICP 刻蚀，刻蚀速率 ' + rate + ' nm/min'
    sources[0].content += quote + '\n'
    const citations = [{ chunk_id: 'both', kind: 'text', quote }]
    const id = 'C' + rate
    const comparison = 'E' + rate
    report.cases.push({ ...setup, id, model, process: 'ICP 刻蚀', conditions: [], citations })
    metric.comparisons.push({ ...first, id: comparison, case_id: id, comparability: 'comparable',
      numeric_relation: status === 'met' ? 'within' : 'outside', citations: structuredClone(citations),
      observed: { ...first.observed!, value: rate, raw: rate + ' nm/min' } })
    report.device_assessments.push({ ...template, model, case_ids: [id], assessment,
      joint_case_ids: status === 'met' ? [id] : [],
      metric_results: [{ metric_id: metric.id, comparison_ids: [comparison], status }] })
  }
  const verify = () => parseAgentReview(JSON.stringify(report), demand, sources).report
  assert.deepEqual(verify().device_assessments.map(d => d.assessment), ['gap', 'demonstrated'])
  metric.comparisons[1].citations[0].quote = '刻蚀速率 2050 nm/min'
  assert.throws(verify, /型号与实测/)
  metric.comparisons[1].citations[0].quote = sources[0].content.trim()
  assert.throws(verify, /型号与实测/)
})

test('restores the exact PDF excerpt when whitespace changes, but never a changed value', () => {
  const sources = refs.map(ref => ({ ...ref, content: ref.content.replace('刻蚀速率 1762', '刻蚀速率  \n1762') }))
  const verify = () => parseAgentReview(JSON.stringify(example), demand, sources)
  assert.equal(verify().report.metrics[2].comparisons[0].citations[0].quote, '刻蚀速率  \n1762 nm/min')
  for (const ref of sources) ref.content = ref.content.replace('1762 nm/min', '1763 nm/min')
  assert.throws(verify, /无法核对引用/)
})

test('combines wafer size and sample type without ignoring a different diameter', () => {
  const report = structuredClone(example)
  const m = report.metrics[2]
  report.scopes[0].conditions = ['6 英寸晶圆']
  Object.assign(report.cases[0], { process: 'ICP 刻蚀', conditions: ['尺寸字段 6inch', '样品类型 wafer'] })
  m.comparisons[0].comparability = 'comparable'
  m.status = 'not_met'
  const device = report.device_assessments[0]
  device.metric_results[2].status = 'not_met'
  device.assessment = 'gap'
  assert.equal(parse(report).report.metrics[2].status, 'not_met')
  report.scopes[0].conditions = ['8 英寸晶圆']
  assert.equal(parse(report).report.metrics[2].status, 'verify')
})

test('a placeholder with no measured value does not count as device evidence', () => {
  const report = structuredClone(example)
  const m = report.metrics[2]
  const c = m.comparisons[0]
  const result = report.device_assessments[0].metric_results[2]
  result.status = m.status = 'no_evidence'
  assert.throws(() => parse(report))
  Object.assign(c, { observed: null, numeric_relation: 'not_applicable' })
  const parsed = parse(report).report
  assert.deepEqual(parsed.metrics[2].comparisons, [])
  assert.deepEqual(parsed.device_assessments[0].metric_results[2].comparison_ids, [])
})

test('only an explicitly requested model may have no cases and it can never pass', () => {
  const report = structuredClone(example)
  const missing = {
    ...report.device_assessments[0], case_ids: [], model: 'NE-550EX', assessment: 'insufficient_evidence',
    metric_results: report.metrics.map(m => ({ metric_id: m.id, comparison_ids: [], status: 'no_evidence' })),
  }
  report.device_assessments.push(missing)
  const verify = () => parseAgentReview(JSON.stringify(report), demand + '，对比 NE-550EX', refs)
  assert.throws(() => parse(report), /型号必须来自/)
  assert.equal(verify().report.device_assessments[1].assessment, 'insufficient_evidence')
  missing.assessment = 'needs_validation'
  assert.throws(verify)
})

test('unnamed literature alongside a real model remains visible only in the overall report', () => {
  const report = structuredClone(example)
  const sample = structuredClone(report.cases[0])
  Object.assign(sample, { id: 'literature', model: null })
  report.cases.push(sample)
  const anonymous = structuredClone(report.device_assessments[0])
  Object.assign(anonymous, { model: null, case_ids: [sample.id] })
  report.device_assessments.push(anonymous)
  const metric = report.metrics[2]
  const c = structuredClone(metric.comparisons[0])
  Object.assign(c, { id: 'literature-rate', case_id: sample.id, comparability: 'partial', numeric_relation: 'overlap' })
  metric.comparisons.push(c)
  const result = parse(report).report
  assert.deepEqual(result.device_assessments.map(d => d.model), ['NE550'])
  assert.equal(result.metrics[2].comparisons[1].numeric_relation, 'outside')
  assert.equal(result.metrics[2].status, 'verify')
})

test('new reports require a concise single-line title distinct from the summary', () => {
  const report = structuredClone(example)
  report.title = '  InP ICP 刻蚀工艺评估  '
  assert.equal(parse(report).report.title, 'InP ICP 刻蚀工艺评估')
  for (const title of [undefined, '   ', 'InP\n刻蚀', '字'.repeat(61)]) {
    Object.assign(report, { title })
    assert.throws(() => parse(report), /格式错误/)
  }
})

test('generated summaries cannot serve as measurement citations', () => {
  for (const type of ['summary', 'table_summary', 'image_caption']) {
    assert.throws(() => parseAgentReview(JSON.stringify(example), demand, refs.map(r => ({ ...r, chunk_type: type }))), /无法核对引用/)
  }
})

test('separate source documents cannot be folded into one experiment', () => {
  const sources = refs.map(r => r.id.endsWith('image') ? { ...r, knowledge_id: 'other' } : r)
  assert.throws(() => parseAgentReview(JSON.stringify(example), demand, sources), /不同文档/)
})
