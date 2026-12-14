import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareEtchingDemand, demandMeasurements, readEtchingCaseDocument } from '../src/views/customer-insights/processComparison'
import { findEtchingFollowUp, type EtchingSourceChunk } from './etchingFollowUp'

const cases = readEtchingCaseDocument(`## PZT｜NE550
- 机台 NE550；尺寸字段 6inch；样品类型 Wafer。
### 历史实测
- 刻蚀速率 126.5 nm/min。`)
const demand = '6 英寸 PZT 晶圆 NE550 刻蚀；刻蚀速率 >70 nm/min；片内均匀性 <5%'
const extraction = { quote: demand, material: 'PZT', conditions: ['6 英寸晶圆', 'NE550'], targets: demandMeasurements(demand) }
const passage = '6 英寸 PZT 晶圆刻蚀，机台 NE550，实测：片内均匀性 4.2%。'

function chunk(id: string, content: string, knowledge_base_id = 'capabilities'): EtchingSourceChunk {
  return { id, content, knowledge_id: `doc-${id}`, knowledge_base_id, chunk_type: 'text', content_revision: 1, is_enabled: true,
    source_locators: [{ type: 'pdf', page: 8 }] }
}

test('searches only the missing metric and opens a directly supported same-condition passage', async () => {
  const result = compareEtchingDemand(cases, demand, extraction)
  const source = chunk('correct', passage)
  const queries: string[] = []
  const out = await findEtchingFollowUp(result, demand, extraction, 'capabilities', async query => {
    queries.push(query)
    return [source, source]
  }, async () => source)
  assert.equal(queries.length, 1)
  assert.match(queries[0], /PZT.*片内均匀性.*6inch.*NE550/)
  assert.equal(out?.[0].targetIndex, 1)
  assert.equal(out?.[0].status, 'checked')
  const [found] = out?.[0].evidence ?? []
  assert.equal(found.quote, passage)
  assert.equal(found.source.chunkId, 'correct')
  assert.equal(found.source.locators?.[0].page, 8)
  assert.equal(found.judgment.label, '口径待确认')
  assert.equal(result.cases[0].rows[1].judgment.label, '缺实测')
})

test('rejects changed conditions, requirements, merged context, and another knowledge base', async () => {
  const result = compareEtchingDemand(cases, demand, extraction)
  const invalid = [
    chunk('size', passage.replace('6 英寸', '4 英寸')),
    chunk('model', passage.replace('NE550', 'NLD570')),
    chunk('carrier', passage.replace('晶圆', '裸片')),
    chunk('target', passage.replace('实测', '目标')),
    chunk('material', passage.replace('实测：', '实测：GaN ')),
    chunk('scope', passage, 'other'),
  ]
  const lookedUp: string[] = []
  const out = await findEtchingFollowUp(result, demand, extraction, 'capabilities', async () => invalid, async ({ chunkId }) => {
    lookedUp.push(chunkId)
    return invalid.find(item => item.id === chunkId)
  })
  assert.ok(!lookedUp.includes('scope'))
  assert.deepEqual(out, [{ targetIndex: 1, status: 'checked', evidence: [] }])
})

test('uses a structured report section and also checks conditions outside the standard model and size fields', async () => {
  const scopedDemand = `${demand}；基板 SiO2`
  const result = compareEtchingDemand(cases, scopedDemand, extraction)
  const document = (substrate: string) => `## PZT｜NE550
- 机台 NE550；尺寸字段 6inch；样品类型 Wafer；基板 ${substrate}。
### 历史实测
- 刻蚀速率 135 nm/min。
- 片内均匀性 4.2%。
### 历史客户要求
- 片内均匀性 2.0%。`
  const sources = [chunk('other', document('Si')), chunk('right', document('SiO2'))]
  const out = await findEtchingFollowUp(result, scopedDemand, extraction, 'capabilities', async () => sources,
    async ({ chunkId }) => sources.find(item => item.id === chunkId))
  assert.deepEqual(out?.map(item => item.evidence.map(evidence => [evidence.source.chunkId, evidence.quote])), [
    [['right', '刻蚀速率 135 nm/min']], [['right', '片内均匀性 4.2%']],
  ])
})

test('a search failure preserves the baseline and reports unavailable evidence', async () => {
  const result = compareEtchingDemand(cases, demand, extraction)
  const out = await findEtchingFollowUp(result, demand, extraction, 'capabilities', async () => {
    throw new Error('unavailable')
  }, async () => assert.fail('should not read chunks'))
  assert.deepEqual(out, [{ targetIndex: 1, status: 'unavailable', evidence: [] }])
  assert.match(result.cases[0].rows[0].observed, /126.5/)
})

test('skips lookup when every requested item already has a comparable measurement', async () => {
  const onlyRate = '6 英寸 PZT 刻蚀；刻蚀速率 >70 nm/min'
  const out = await findEtchingFollowUp(compareEtchingDemand(cases, onlyRate), onlyRate, undefined, 'capabilities',
    async () => assert.fail('should not search'), async () => assert.fail('should not read chunks'))
  assert.equal(out, undefined)
})
