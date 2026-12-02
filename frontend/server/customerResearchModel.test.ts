import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeResearch, extractResearchBatch } from './customerResearchModel'
import type { TrendRecord } from './customerTrendModel'
import { requestTrendResponse } from './customerTrendResponse'
import { checkResearchCoverage, researchMetrics } from '../src/views/customer-insights/researchMetrics'
import { researchEvidence, researchQuery, researchTargetBreakdown, sharedResearchIssues, sharedResearchSignals } from '../src/views/customer-insights/researchIssues'

const example = (id: string, kind: 'lead' | 'report', company: string, detail: string): TrendRecord => ({
  source: { id, documentId: kind, kind, company, sheet: '合并', row: 2, date: '2026-04-02' },
  fields: { company, notes: '客户希望评估刻蚀深度', detail, conditions: '测试条件为 4 英寸基板' },
})

function answer(record: TrendRecord, value: number, upper?: number, id = 'S1') {
  return {
    id, items: [{
      customer: record.source.company, title: '氧化钛刻蚀深度', material: 'TiO₂', process: '干法刻蚀',
      metric: '刻蚀深度', product: '刻蚀与等离子处理设备', question: '如何确认刻蚀终点？',
      quoteField: 'notes', quote: record.fields.notes,
      targets: [{ quoteField: 'detail', quote: record.fields.detail, value, upper,
        operator: upper === undefined ? '=' : 'range', unit: 'nm', method: '', conditions: '4 英寸基板' }],
    }],
  }
}

test('analyzes complete workbook fields and preserves separate customer intervals under the same topic', async () => {
  const lead = example('lead-1', 'lead', '客户甲', '要求刻蚀 TiO₂ 到 280-290 nm')
  const report = example('report-1', 'report', '客户乙', '目标深度 300 nm')
  let progress = 0
  const [topic] = await analyzeResearch([lead, report], async (prompt, input, validate) => {
    assert.match(prompt, /客户提出的目标/)
    assert.deepEqual((input as { fields: unknown }[]).map(row => row.fields),
      [lead, report].map(item => ({ ...item.fields, date: item.source.date })))
    return validate([answer(lead, 280, 290), answer(report, 300, undefined, 'S2')])
  }, async count => { progress += count }, () => assert.fail('valid examples should pass'))

  assert.equal(progress, 2)
  assert.equal(topic.title, 'TiO₂ · 干法刻蚀 · 刻蚀深度')
  assert.equal(topic.customerCount, 2)
  assert.deepEqual(topic.targets.map(target => [target.value, target.upper]), [[280, 290], [300, undefined]])
  const [first] = researchEvidence(topic)
  assert.equal(first.demand.targets[0].sourceId, first.item.id)
  assert.equal(first.demand.targets[0].expression, lead.fields.detail)
  assert.match(researchQuery(topic), /干法刻蚀.*刻蚀深度/)
})

test('rejects fabricated numeric targets, conditions and source excerpts', () => {
  const lead = example('lead-1', 'lead', '客户甲', '要求刻蚀 TiO₂ 到 280-290 nm')
  assert.throws(() => extractResearchBatch([answer(lead, 280, 295)], [lead]), /原文引用/)
  const bogus = answer(lead, 280, 290)
  bogus.items[0].targets[0].conditions = '8 英寸基板'
  assert.throws(() => extractResearchBatch([bogus], [lead]), /原文引用/)
  bogus.items[0].targets[0].quoteField = 'notes'
  assert.throws(() => extractResearchBatch([bogus], [lead]), /原文引用/)
})

test('isolates failed rows while retaining validated research evidence', async () => {
  const valid = example('lead', 'lead', '客户甲', '目标深度 280 nm')
  const invalid = example('report', 'report', '客户乙', '目标深度 300 nm')
  const skipped: string[] = []
  let progress = 0
  const [topic] = await analyzeResearch([valid, invalid], async (_, input, validate) => {
    const rows = input as { kind: string }[]
    return validate(rows.length === 1 && rows[0].kind === 'lead' ? [answer(valid, 280)] : [])
  }, async count => { progress += count }, source => skipped.push(source.id))
  assert.deepEqual(skipped, ['report'])
  assert.equal(progress, 2)
  assert.equal(topic.customerCount, 1)
})

test('only compares a measured value when metric, unit, method and conditions match', () => {
  const [target] = researchMetrics('Within-wafer uniformity < 2%；测量方法: 49点法；测试条件: 4英寸')
  const topic = { material: 'InP', process: 'ICP 刻蚀', metric: '片内均匀性', targets: [target] }
  const check = (...content: string[]) => checkResearchCoverage(topic, content.map(value => ({ content: value })))
  assert.equal(check().status, 'missing')
  assert.equal(checkResearchCoverage(topic, null).status, 'unavailable')
  assert.equal(check('InP ICP 刻蚀；实测片内均匀性 1.8%；测量方法: 49点法；测试条件: 6英寸').status, 'conditions')
  assert.equal(check('InP ICP 刻蚀；实测片内均匀性 1.8%；测量方法: 49点法；测试条件: 4英寸').matched, 1)
  assert.equal(check('InP ICP 刻蚀；实测片内均匀性 2%；测量方法: 49点法；测试条件: 4英寸').matched, 0)
  assert.equal(check('InP ICP 刻蚀；目标片内均匀性 <2%；尚未实测').status, 'missing')
  const range = { ...topic, targets: [{ ...target, operator: 'range', value: 1.5, upper: 2 }] }
  const [content] = ['InP ICP 刻蚀；实测片内均匀性 1.8%；测量方法: 49点法；测试条件: 4英寸']
  assert.equal(checkResearchCoverage(range, [{ content }]).matched, 1)
})

test('retries with specific field errors and keeps verified targets when other fields stay invalid', async () => {
  const row = example('lead-1', 'lead', '客户甲', '要求刻蚀 TiO₂ 到 280-290 nm')
  const output = answer(row, 280, 290)
  const [target] = output.items[0].targets
  target.conditions = '4 英寸等离子体'
  output.items[0].targets.push({ ...target, value: 270, conditions: '' })
  const supporting = example('report-1', 'report', '客户乙', '目标深度 300 nm')
  const reviews: { reasons: string[]; retained: boolean }[] = []
  const retries: string[] = []
  let progress = 0
  const [issue] = await analyzeResearch([row, supporting], async (prompt, input, validate) => {
    const records = input as unknown[]
    const response = records.length > 1 ? [output, answer(supporting, 300, undefined, 'S2')] : [output]
    return (await requestTrendResponse(prompt, JSON.stringify(input), async query => {
      if (query.includes('本次需要修正的字段')) retries.push(query.split('\n\n')[0])
      return JSON.stringify(response)
    }, validate)).result
  }, async count => { progress += count }, (_, reasons, retained) => reviews.push({ reasons, retained }))

  assert.equal(progress, 2)
  assert.equal(issue.customerCount, 2)
  assert.deepEqual(issue.targets.map(item => [item.value, item.conditions]), [[300, '4 英寸基板'], [280, '']])
  assert.equal(reviews.length, 1)
  assert.equal(reviews[0].retained, true)
  assert.deepEqual(reviews[0].reasons, [
    '议题 1指标 1 · 测试条件未在原表中找到',
    '议题 1指标 2 · 目标数值或区间端点未在引用中找到',
  ])
  assert.equal(retries.length, 2)
  assert.ok(retries.every(query => query.includes('S1 议题 1指标 1 · 测试条件未在原表中找到')))
})

test('repairs uniquely attributable excerpts and verifies numeric typography without changing units', () => {
  const lead = example('lead-1', 'lead', '客户甲', '目标深度 2 × 10⁻⁶ m')
  const output = answer(lead, 2e-6)
  const target = output.items[0].targets[0]
  target.quoteField = 'notes'
  target.unit = 'm'
  assert.equal(extractResearchBatch([output], [lead])[0].targets[0].value, 2e-6)

  const pressure = example('lead-1', 'lead', '客户甲', '目标压力 2 MPa')
  const response = answer(pressure, 2)
  response.items[0].targets[0].unit = 'Pa'
  assert.throws(() => extractResearchBatch([response], [pressure]), /单位未在数值引用中找到/)
})

test('retains an evidenced technical issue even if its metric is missing', async () => {
  const row = example('lead-1', 'lead', '客户甲', '要求刻蚀 TiO₂ 到 280-290 nm')
  const output = answer(row, 280, 290)
  output.items[0].metric = ''
  const reasons: string[] = []
  const [issue] = await analyzeResearch([row], async (_, __, validate) => validate([output]),
    async () => {}, (_, causes, retained) => {
      assert.equal(retained, true)
      reasons.push(...causes)
    })
  assert.equal(issue.title, '氧化钛刻蚀深度')
  assert.deepEqual(issue.targets, [])
  assert.match(reasons.join('；'), /数值缺少对应指标名称/)
})

test('summarizes only multiple confirmed customers and preserves citations for cross-context findings', async () => {
  const one = example('one', 'lead', '客户甲', '目标深度 280 nm')
  const repeat = example('repeat', 'report', '客户甲', '目标深度 280 nm')
  const two = example('two', 'report', '客户乙', '目标深度 300 nm')
  const otherContext = example('other', 'lead', '客户乙', '目标深度 40 nm')
  const unknown = example('unknown', 'lead', '代理商', '目标深度 300 nm')
  const other = answer(otherContext, 40, undefined, 'S4')
  other.items[0].material = 'SiC'
  const unattributed = answer(unknown, 300, undefined, 'S5')
  unattributed.items[0].customer = ''
  const issues = await analyzeResearch([one, repeat, two, otherContext, unknown], async (_, __, validate) =>
    validate([answer(one, 280), answer(repeat, 280, undefined, 'S2'), answer(two, 300, undefined, 'S3'), other, unattributed]),
  async () => {}, () => assert.fail('fixtures should validate'))

  const shared = sharedResearchIssues(issues)
  assert.equal(shared.length, 1)
  assert.deepEqual(shared[0].demands.map(row => row.customer), ['客户甲', '客户乙'])
  assert.deepEqual(researchTargetBreakdown(shared[0]).values, [{ label: '280nm', customers: 1 }, { label: '300nm', customers: 1 }])
  const [signal] = sharedResearchSignals(issues)
  assert.equal(signal.metric, '刻蚀深度')
  assert.equal(signal.customerCount, 2)
  assert.equal(signal.contexts.length, 2)
  assert.deepEqual(signal.contexts[1].citations.map(row => [row.customer, row.source.id, row.targets[0].value]),
    [['客户乙', 'other', 40]])
})
