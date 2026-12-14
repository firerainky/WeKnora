import assert from 'node:assert/strict'
import test from 'node:test'
import { compareEtchingDemand, readEtchingCaseDocument } from '../src/views/customer-insights/processComparison'
import { findHistoricalTarget } from '../src/views/customer-insights/reviewHistoricalMeasurements'
import { parseProcessDemandExtraction, ruleProcessDemandPlan } from './processDemandExtraction'

const etch = '6 英寸 PZT 刻蚀，刻蚀速率要保持在 70 纳米/分钟以上'
const film = '300 mm 基板做 OTS 成膜，平均膜厚 22–24 nm'
const demand = etch + '。' + film
const response = { ambiguous: false, groups: [
  { process: 'etching', quote: etch, material: 'PZT', conditions: ['6 英寸'],
    metrics: [{ id: 'rate', quote: '刻蚀速率要保持在 70 纳米/分钟以上', threshold: '70 纳米/分钟以上' }] },
  { process: 'deposition', quote: film, material: 'OTS', conditions: ['300 mm 基板'],
    metrics: [{ id: 'filmMeanThickness', quote: '平均膜厚 22–24 nm', threshold: '22–24 nm' }] },
] }
const fallback = ruleProcessDemandPlan(demand)

test('validates exact original excerpts, splits the processes, and compares a prose threshold using shared rules', () => {
  const plan = parseProcessDemandExtraction(JSON.stringify(response), demand, fallback)
  assert.equal(plan?.method, 'model')
  assert.deepEqual(plan?.groups.map(group => [group.process, group.extraction?.material, group.extraction?.conditions]), [
    ['etching', 'PZT', ['6 英寸']], ['deposition', 'OTS', ['300 mm 基板']],
  ])
  const group = plan!.groups[0]
  assert.equal(group.extraction?.targets[0].quote, '刻蚀速率要保持在 70 纳米/分钟以上')
  assert.equal(group.extraction?.targets[0].value, '≥70 nm/min')
  const cases = readEtchingCaseDocument('## PZT｜NE550\n- 机台 6 英寸\n### 历史实测\n刻蚀速率 126.5 nm/min')
  const result = compareEtchingDemand(cases, group.demand, group.extraction)
  assert.equal(result.cases[0].rows[0].judgment.label, '数值满足')
  assert.deepEqual(findHistoricalTarget([{ process: group.process, result, libraryId: 'library', knowledgeId: 'file' }],
    { label: '刻蚀速率', quote: response.groups[0].metrics[0].quote }), { group: 0, index: 0 })
})

test('rejects invented values and conditions, unsupported IDs, partial ranges and missing requirements', () => {
  for (const change of [
    (value: typeof response) => { value.groups[0].metrics[0].threshold = '75 纳米/分钟以上' },
    (value: typeof response) => { value.groups[0].conditions = ['8 英寸'] },
    (value: typeof response) => { value.groups[0].material = 'InP' },
    (value: typeof response) => { value.groups[0].metrics[0].id = 'filmRate' },
    (value: typeof response) => { value.groups[1].metrics[0].threshold = '24 nm' },
    (value: typeof response) => { value.groups[1].metrics[0].quote = '膜厚 22–24 nm' },
    (value: typeof response) => { value.groups[1].metrics = [] },
    (value: typeof response) => { value.groups.pop() },
  ]) {
    const candidate = structuredClone(response)
    change(candidate)
    assert.equal(parseProcessDemandExtraction(JSON.stringify(candidate), demand, fallback), undefined)
  }
  assert.equal(parseProcessDemandExtraction('incomplete model output', demand, fallback), undefined)
})

test('keeps the existing rule-based grouping when no checked model output is available', () => {
  assert.deepEqual(fallback.groups.map(group => group.process), ['etching', 'deposition'])
  const onlyFilm = ruleProcessDemandPlan(demand, 'deposition')
  assert.deepEqual(onlyFilm.groups.map(group => group.process), ['deposition'])
  assert.deepEqual(ruleProcessDemandPlan(demand, 'deposition', true), onlyFilm)
  const filmOnlyAnswer = { ...response, groups: [response.groups[1]] }
  assert.equal(parseProcessDemandExtraction(JSON.stringify(filmOnlyAnswer), demand, onlyFilm, 'deposition')?.method, 'model')
})

test('carries grounded sample conditions forward only with an explicit same-sample reference', () => {
  const scoped = '在同一片基板上做 OTS 成膜，平均膜厚 22–24 nm'
  const input = etch + '。' + scoped
  const filmGroup = { ...response.groups[1], quote: scoped, conditions: ['6 英寸'] }
  const answer = { groups: [response.groups[0], filmGroup] }
  const plan = parseProcessDemandExtraction(JSON.stringify(answer), input, ruleProcessDemandPlan(input))
  assert.equal(plan?.groups[1].demand, scoped + '\n6 英寸')
  const noReference = scoped.replace('在同一片基板上', '')
  const revised = etch + '。' + noReference
  assert.equal(parseProcessDemandExtraction(JSON.stringify({ groups: [response.groups[0], { ...filmGroup, quote: noReference }] }),
    revised, ruleProcessDemandPlan(revised)), undefined)
})

test('does not use a threshold cut out of a sentence that explicitly waives the requirement', () => {
  const input = '6 英寸 PZT 刻蚀，不要求刻蚀速率 >70 nm/min'
  const answer = { groups: [{ ...response.groups[0], quote: input,
    metrics: [{ id: 'rate', quote: '刻蚀速率 >70 nm/min', threshold: '>70 nm/min' }] }] }
  assert.equal(parseProcessDemandExtraction(JSON.stringify(answer), input, ruleProcessDemandPlan(input)), undefined)
  const cases = readEtchingCaseDocument('## PZT｜NE550\n- 机台 6 英寸\n### 历史实测\n刻蚀速率 126.5 nm/min')
  assert.equal(compareEtchingDemand(cases, input).targets.length, 0)
})
