import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeTrends, extractTrendBatch, type TrendRecord } from './customerTrendModel'
import { requestTrendResponse, TrendModelResponseError } from './customerTrendResponse'
import { demandStatus, firstTrendDate, firstTrendLabelDate, rankTrends } from '../src/views/customer-insights/demandTrends'

const record = (id: string, kind: 'lead' | 'report', date: string, notes: string): TrendRecord => ({
  source: { id, kind, date, company: '代理商甲', sheet: '合并', row: 2, documentId: kind },
  fields: { company: '代理商甲', endCustomer: kind === 'report' ? '终端厂 A' : '', notes },
})

function item(quote: string, owner = true) {
  return {
    title: 'A 线种子层需求', quote, stage: 'confirmed', products: ['薄膜沉积设备'], applications: ['先进封装'],
    owner: owner ? { name: '终端厂 A', aliases: ['A Corp'], quote: '终端厂 A' } : null,
    materials: [{ name: 'TiN', role: '膜层', status: 'required' }],
    processes: [{ name: '磁控溅射', role: '沉积', status: 'required' }, { name: 'ALD', role: '沉积', status: 'option' }],
    pairs: [{ material: 'TiN', process: '磁控溅射' }, { material: 'TiN', process: 'ALD' }],
  }
}

test('uses cross-batch report evidence to resolve an earlier intermediary lead and count one demand', async () => {
  const lead = record('lead', 'lead', '2026-04-01', '代理商咨询 A 线种子层')
  const blank = Array.from({ length: 5 }, (_, i) => record(`blank${i}`, 'lead', '', '展台介绍'))
  const report = record('report', 'report', '2026-05-01', '终端厂 A 确认 A 线种子层使用磁控溅射沉积 TiN，ALD 备选')
  const followUp = record('followup', 'report', '2026-06-01', '终端厂 A 的 A 线种子层已打样')
  let passes = 0
  const demands = await analyzeTrends([lead, ...blank, report, followUp], async (prompt, input, validate) => {
    if (Array.isArray(input)) {
      return validate(input.map(row => ({ id: row.id, items: row.fields.notes === '展台介绍' ? [] : [
        row.kind === 'lead' ? { ...item(row.fields.notes, false), materials: [], processes: [], pairs: [] } : item(row.fields.notes),
      ] })))
    }
    assert.match(prompt, /真实需求方|同一个/)
    const candidates = (input as { candidates: { id: string }[] }).candidates
    return validate({ state: 'same', id: candidates[0].id })
  }, async () => { passes++ }, async () => {})

  assert.equal(passes, 5)
  assert.equal(demands.length, 1)
  const demand = demands[0]
  assert.equal(demand.customer, '终端厂 A')
  assert.equal(demandStatus(demand, 'lead'), 'confirmed')
  assert.equal(firstTrendDate(demand), '2026-04-01')
  assert.equal(firstTrendLabelDate(demand, 'materials', 'tin'), '2026-05-01')
  assert.deepEqual(demand.observations.map(observation => observation.source.id), ['lead', 'report', 'followup'])
  assert.deepEqual(rankTrends(demands, 'all', 'pairs').map(row => [row.label, row.customers.size, row.demands.length]), [['TiN × 磁控溅射', 1, 1]])
  assert.equal(rankTrends(demands, 'lead', 'materials').length, 0)
})

test('rejects fabricated evidence, unsupported categories and omitted source rows', () => {
  const report = record('report', 'report', '2026-05-01', '终端厂 A 需要种子层')
  assert.throws(() => extractTrendBatch([{ id: 'S1', items: [item('不存在的证据')] }], [report]), /无效字段/)
  assert.throws(() => extractTrendBatch([{ id: 'S1', items: [{ ...item(report.fields.notes as string), products: ['随意新类'] }] }], [report]), /无效字段/)
  assert.throws(() => extractTrendBatch([], [report]), /无效字段/)
})

test('keeps unresolved attribution separate from confirmed demand', async () => {
  const lead = record('lead', 'lead', '', '代理商咨询 A 线种子层')
  const demands = await analyzeTrends([lead], async (_prompt, _input, validate) =>
    validate([{ id: 'S1', items: [item(lead.fields.notes as string, false)] }]), async () => {}, async () => {})
  assert.equal(demandStatus(demands[0], 'all'), 'review')
  assert.equal(demands[0].customerId, null)
})

test('retries malformed JSON from quoted source text and accepts a single fenced response', async () => {
  const source = record('report', 'report', '2026-05-01', '终端厂 A 确认 "A 线" 要种子层')
  const valid = JSON.stringify([{ id: 'S1', items: [item(source.fields.notes as string)] }])
  const broken = valid.replace(/\\"/g, '"')
  const calls: string[] = []
  const { result } = await requestTrendResponse('分析', '[]', async query => {
    calls.push(query)
    return calls.length === 1 ? broken : `分析结果：\n\`\`\`json\n${valid}\n\`\`\``
  }, value => extractTrendBatch(value, [source]))
  assert.equal(calls.length, 2)
  assert.match(calls[1], /英文双引号/)
  assert.equal(result[0].observation.quote, source.fields.notes)
})

test('splits a rejected batch and validates every source before continuing', async () => {
  const sources = [record('first', 'report', '', '终端厂 A 需要种子层'), record('second', 'lead', '', '展台介绍')]
  const sizes: number[] = []
  const demands = await analyzeTrends(sources, async (_prompt, input, validate) => {
    assert.ok(Array.isArray(input))
    sizes.push(input.length)
    if (input.length > 1) throw new TrendModelResponseError('模型返回的 JSON 无法解析')
    const [row] = input
    return validate([{ id: row.id, items: row.kind === 'report' ? [item(row.fields.notes)] : [] }])
  }, async () => {}, async () => {})
  assert.deepEqual(sizes, [2, 1, 1])
  assert.equal(demands[0].observations[0].source.id, 'first')
  await assert.rejects(analyzeTrends(sources.slice(0, 1), async () => {
    throw new TrendModelResponseError('模型返回的 JSON 无法解析')
  }, async () => {}, async () => {}), /营业报告 · 合并 第 2 行/)
})

test('repairs witnessed company-field wrappers only against the named original field', () => {
  const source = record('first', 'report', '', '终端厂 A 需要种子层')
  for (const quote of ['company: 代理商甲', 'company字段为代理商甲', 'company: 终端厂 A']) {
    const value = { ...item(source.fields.notes as string), owner: { name: '代理商甲', aliases: [], quote } }
    const [result] = extractTrendBatch([{ id: 'S1', items: [value] }], [source])
    assert.equal(result.owner?.quote ?? null, quote.includes('代理商甲') ? '代理商甲' : null)
  }
})

test('records unrecoverable source rows and keeps independently validated rows', async () => {
  const sources = [record('first', 'report', '', '终端厂 A 需要种子层'), record('second', 'lead', '', '展台介绍')]
  const skipped: string[] = []
  const demands = await analyzeTrends(sources, async (_prompt, input, validate) => {
    assert.ok(Array.isArray(input))
    if (input.some(row => row.kind === 'lead')) throw new TrendModelResponseError('模型返回的 JSON 无法解析')
    return validate([{ id: 'S1', items: [item(input[0].fields.notes)] }])
  }, async () => {}, async () => {}, source => skipped.push(source.id))
  assert.deepEqual(skipped, ['second'])
  assert.deepEqual(demands.flatMap(demand => demand.observations.map(item => item.source.id)), ['first'])
})
