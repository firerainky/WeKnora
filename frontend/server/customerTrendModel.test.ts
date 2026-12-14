import assert from 'node:assert/strict'
import test from 'node:test'
import * as XLSX from 'xlsx'
import { analyzeTrends, extractTrendBatch, recoverTrendSourceCounts, reportSegments, type TrendRecord } from './customerTrendModel'
import { parseTrendOptions, readTrendOptions } from './customerTrendOptions'
import { requestTrendResponse, TrendModelResponseError } from './customerTrendResponse'
import { demandStatus, firstTrendDate, firstTrendLabelDate, rankTrends } from '../src/views/customer-insights/demandTrends'

const record = (id: string, kind: 'lead' | 'report', date: string, notes: string): TrendRecord => ({
  source: { id, kind, date, company: '代理商甲', sheet: '合并', row: 2, documentId: kind },
  fields: { company: '代理商甲', endCustomer: kind === 'report' ? '终端厂 A' : '', notes },
})

test('rebuilds coverage and isolated process mentions from the original saved workbook', async () => {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ['会社名', '日付', '製品別', 'コメント(商談明細)'],
    ['A', '2026/3/2', 'Etching', ''], ['B', '2026/3/3', 'Sputter', ''], ['C', '2026/4/3', 'Dry Pump', ''],
  ]), '合并')
  const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  const snapshot = { id: 'saved', publishedAt: '', leadCustomers: 3, leadRows: 3, reportRows: 0, demands: [],
    files: [{ id: 'lead', digest: 'abc', name: 'lead.xlsx', type: 'xlsx' as const }],
    skippedSources: [{ ...record(JSON.stringify(['lead', '合并:3']), 'lead', '2026-03-03', '').source }],
  }
  const counts = await recoverTrendSourceCounts(snapshot, async () => bytes)
  assert.deepEqual(counts?.coverage.map(row => [row.month, row.lead, row.skippedLead]), [['2026-03', 2, 1], ['2026-04', 1, 0]])
  assert.deepEqual(counts?.processMentions.map(item => item.processes), [['刻蚀']])
  assert.equal(await recoverTrendSourceCounts({ ...snapshot, leadRows: 4 }, async () => bytes), undefined)
})

function item(quote: string, owner = true) {
  return {
    title: 'A 线种子层需求', quote, stage: 'confirmed', products: ['电子设备 · Packaging（封装）'], applications: [],
    owner: owner ? { name: '终端厂 A', aliases: ['A Corp'], quote: '终端厂 A' } : null,
    materials: [{ name: 'TiN', role: '膜层', status: 'required' }],
    processes: [{ name: '磁控溅射', role: '沉积', status: 'required' }, { name: 'ALD', role: '沉积', status: 'option' }],
    pairs: [{ material: 'TiN', process: '磁控溅射' }, { material: 'TiN', process: 'ALD' }],
  }
}

const reportItem = (quote = 3) => ({
  ...item(''), quote, requirements: [quote], validation: [], commercial: [], context: [],
})

test('uses cross-batch report evidence to resolve an earlier intermediary lead and count one demand', async () => {
  const lead = record('lead', 'lead', '2026-04-01', '代理商咨询 A 线种子层')
  const blank = Array.from({ length: 5 }, (_, i) => record(`blank${i}`, 'lead', '', '展台介绍'))
  const report = record('report', 'report', '2026-05-01', '终端厂 A 确认 A 线种子层使用磁控溅射沉积 TiN，ALD 备选')
  const followUp = record('followup', 'report', '2026-06-01', '终端厂 A 的 A 线种子层已打样')
  let passes = 0
  const options = readTrendOptions()
  const demands = await analyzeTrends([lead, ...blank, report, followUp], async (prompt, input, validate) => {
    if (prompt.startsWith('逐事项')) {
      const { sources } = input as { sources: { kind: string }[] }
      return validate([{ id: 'D1', ...(sources[0].kind === 'lead' ? { issue: '代询' } : { subject: '终端厂 A' }) }])
    }
    if (Array.isArray(input)) {
      assert.ok(prompt.includes(JSON.stringify(options.productCategories)))
      assert.ok(prompt.includes(JSON.stringify(options.applicationCategories)))
      return validate(input.map(row => ({ id: row.id, items: row.fields?.notes === '展台介绍' ? [] : [
        row.kind === 'lead' ? { ...item(row.fields.notes, false), materials: [], processes: [], pairs: [] } : reportItem(),
      ] })))
    }
    assert.match(prompt, /真实需求方|同一个/)
    if (prompt.includes('同一个')) {
      const pair = input as {incoming: {fullReport: TrendRecord['fields']}, candidates: {observations: {fullReport: TrendRecord['fields']}[]}[]}
      assert.deepEqual(pair.incoming.fullReport, followUp.fields)
      assert.deepEqual(pair.candidates[0].observations[0].fullReport, report.fields)
    }
    const candidates = (input as { candidates: { id: string }[] }).candidates
    return validate({ state: 'same', id: candidates[0].id })
  }, async () => { passes++ }, async () => {})

  assert.equal(passes, 6)
  assert.equal(demands.length, 1)
  const demand = demands[0]
  assert.equal(demand.customer, '终端厂 A')
  assert.equal(demandStatus(demand, 'lead'), 'confirmed')
  assert.equal(firstTrendDate(demand), '2026-04-01')
  assert.equal(firstTrendLabelDate(demand, 'materials', 'tin'), '2026-05-01')
  assert.deepEqual(demand.observations.map(observation => observation.source.id), ['lead', 'report', 'followup'])
  assert.deepEqual(rankTrends(demands, 'all', 'pairs').map(row => [row.label, row.customers.size, row.demands.length]), [['TiN × 溅射', 1, 1]])
  assert.equal(rankTrends(demands, 'lead', 'materials').length, 0)
})

test('rejects fabricated evidence, unsupported categories and omitted source rows', () => {
  const report = record('report', 'report', '2026-05-01', '终端厂 A 需要种子层')
  assert.throws(() => extractTrendBatch([{ id: 'S1', items: [item('不存在的证据')] }], [report]), /无效字段/)
  assert.throws(() => extractTrendBatch([{ id: 'S1', items: [{ ...item(report.fields.notes as string), products: ['随意新类'] }] }], [report]), /无效字段/)
  assert.throws(() => extractTrendBatch([], [report]), /无效字段/)
})

test('accepts edited categories and rejects duplicate or reserved configuration labels', () => {
  const options = parseTrendOptions('{"productCategories":["新设备类"],"applicationCategories":["新应用类"]}')
  const report = record('report', 'report', '2026-05-01', '终端厂 A 需要种子层')
  const demand = item(report.fields.notes as string)
  const [row] = extractTrendBatch([{ id: 'S1', items: [{ ...demand, products: ['新设备类'], applications: ['新应用类'] }] }], [report], options)
  assert.deepEqual(row.observation.products, ['新设备类'])
  assert.deepEqual(row.observation.applications, ['新应用类'])
  assert.throws(() => extractTrendBatch([{ id: 'S1', items: [demand] }], [report], options), /无效字段/)
  assert.throws(() => parseTrendOptions('{"productCategories":["ICP","ＩＣＰ"],"applicationCategories":["新应用类"]}'), /重复/)
  assert.throws(() => parseTrendOptions('{"productCategories":["未分类"],"applicationCategories":["新应用类"]}'), /保留名称/)
})

test('keeps unresolved attribution separate from confirmed demand', async () => {
  const lead = record('lead', 'lead', '', '代理商咨询 A 线种子层')
  const demands = await analyzeTrends([lead], async (_prompt, _input, validate) =>
    _prompt.startsWith('逐事项')
      ? validate([{ id: 'D1', issue: '代询' }])
      : validate([{ id: 'S1', items: [item(lead.fields.notes as string, false)] }]), async () => {}, async () => {})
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
  sources.push(record('third', 'lead', '', '一般咨询'))
  const sizes: number[] = []
  const demands = await analyzeTrends(sources, async (_prompt, input, validate) => {
    if (_prompt.startsWith('逐事项')) return validate([{ id: 'D1', subject: '终端厂 A' }])
    assert.ok(Array.isArray(input))
    sizes.push(input.length)
    if (input.length > 1) throw new TrendModelResponseError('模型返回的 JSON 无法解析')
    const [row] = input
    return validate([{ id: row.id, items: row.kind === 'report' ? [reportItem()] : [] }])
  }, async () => {}, async () => {})
  assert.deepEqual(sizes, [2, 1, 1, 1])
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
    if (_prompt.startsWith('逐事项')) return validate([{ id: 'D1', subject: '终端厂 A' }])
    assert.ok(Array.isArray(input))
    if (input.some(row => row.kind === 'lead')) throw new TrendModelResponseError('模型返回的 JSON 无法解析')
    return validate([{ id: 'S1', items: [reportItem()] }])
  }, async () => {}, async () => {}, source => skipped.push(source.id))
  assert.deepEqual(skipped, ['second'])
  assert.deepEqual(demands.flatMap(demand => demand.observations.map(item => item.source.id)), ['first'])
})

test('loads hierarchical product options and keeps same-named children in their own lines', () => {
  const options = readTrendOptions()
  assert.ok(options.productCategories.includes('半导体设备 · 其他'))
  assert.ok(options.productCategories.includes('FPD（VMS） · 其他'))
  assert.ok(options.productCategories.includes('LiB'))
  assert.ok(!options.productCategories.includes('其他'))
  assert.deepEqual(options.applicationCategories, [])
})

test('read a complete report once, preserve each device and its own evidence with duplicate row references', async () => {
  const source = record('a', 'report', '2026-01-13', '')
  source.fields = {
    company: '终端厂 A',
    model: 'PVD、ICP',
    application: '微显示',
    purpose: '方案讨论',
    details: '客户要求25-350度可调，低温吸附待确认。\n需要三波长测试\n另一条线采购刻蚀设备',
    conclusion: '基于现有RFQ调整',
    nextAction: '送片验证',
  }
  const duplicate = { ...source, source: { ...source.source, id: 'b', row: 3 } }
  const segments = reportSegments(source)
  let calls = 0
  const result = await analyzeTrends(
    [source, duplicate],
    async (prompt, input, validate) => {
      if (prompt.startsWith('逐事项')) return validate([{ id: 'D2', subject: '终端厂 A' }, { id: 'D1', subject: '终端厂 A' }])
      calls++
      assert.match(prompt, /完整营业报告/)
      assert.deepEqual(input, [{ id: 'S1', kind: 'report', segments }])
      return validate([
        {
          id: 'S1',
          items: [
            { ...reportItem(5), requirements: [5, 6], validation: [9], context: [8] },
            { ...reportItem(7), title: '刻蚀项目', commercial: [7] },
          ],
        },
      ])
    },
    async () => {},
    async () => {},
  )
  assert.equal(calls, 1)
  assert.equal(result.length, 2)
  const report = result[0].observations[0].report!
  assert.equal(report.copies[0].id, 'b')
  assert.deepEqual(report.requirements, ['客户要求25-350度可调，低温吸附待确认。', '需要三波长测试'])
  assert.deepEqual(report.validation, ['送片验证'])
  assert.deepEqual(report.commercial, [])
  assert.deepEqual(result[1].observations[0].report?.commercial, ['另一条线采购刻蚀设备'])
  assert.throws(
    () => extractTrendBatch([{ id: 'S1', items: [reportItem(99)] }], [source], readTrendOptions(), true),
    /无效/,
  )
})

test('report retries preserve indexed evidence and never turn invented catalog names into labels', async () => {
  const rec = record('a', 'report', '2026-04-02', '终端厂 A 需要种子层')
  const answer = { ...reportItem(), products: ['虚构产品线'] }
  const calls: string[] = []
  const { result } = await requestTrendResponse(
    '读取报告',
    '[]',
    async (query) => {
      calls.push(query)
      return JSON.stringify([{ id: 'S1', items: [calls.length === 1 ? { ...answer, quote: 999 } : answer] }])
    },
    (output) => extractTrendBatch(output, [rec], undefined, true),
    true,
  )
  assert.match(calls[1], /quote 为一个整数/)
  assert.deepEqual(result[0].observation.products, [])
  assert.equal(result[0].observation.quote, rec.fields.notes)
})

test('a person or an unnamed third-party buyer cannot be counted as a confirmed organization', async () => {
  const rec = record('r', 'report', '2026-02-01', '实际购买方为李教授成立的公司')
  const result = await analyzeTrends(
    [rec],
    async (_prompt, _input, validate) =>
      _prompt.startsWith('逐事项') ? validate([{ id: 'D1', contact: '李教授', issue: '买方未具名' }]) : validate([
        {
          id: 'S1',
          items: [
            { ...reportItem(), owner: { name: '李教授成立的公司', aliases: [], quote: '李教授成立的公司' } },
          ],
        },
      ]),
    async () => {},
    async () => {},
  )
  assert.equal(result[0].customerId, null)
  assert.ok(result[0].needsReview)
  assert.match(result[0].reviewReason!, /未具名/)
})

test('bad identity output holds attribution without discarding a technical task', async () => {
  const report = record('r', 'report', '', '终端厂 A 需要种子层')
  const result = await analyzeTrends([report], async (prompt, _, validate) =>
    validate(prompt.startsWith('逐事项') ? [] : [{ id: 'S1', items: [reportItem()] }]), async () => {}, async () => {})
  assert.equal(result[0].customerId, null)
  assert.equal(result[0].observations[0].quote, report.fields.notes)
  assert.match(result[0].reviewReason!, /校验/)
})
