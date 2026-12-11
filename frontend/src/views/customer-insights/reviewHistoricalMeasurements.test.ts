import assert from 'node:assert/strict'
import test from 'node:test'
import { compareEtchingDemand, readEtchingCaseDocument } from './processComparison'
import { hasHistoricalMeasurement, reviewProcessDemands } from './reviewHistoricalMeasurements'

test('keeps all conditions for a single process and skips unrelated requirements', () => {
  const etching = '6 英寸 PZT 刻蚀，速率 >70 nm/min，膜厚 200 nm'
  assert.deepEqual(reviewProcessDemands(etching), {
    groups: [{ process: 'etching', demand: etching }], ambiguous: false,
  })
  assert.equal(reviewProcessDemands('SiO₂ 平均膜厚 20–25 nm').groups[0].process, 'deposition')
  assert.equal(reviewProcessDemands('PZT 刻蚀，检查截面再沉积').groups[0].process, 'etching')
  assert.deepEqual(reviewProcessDemands('抛光速率 50 nm/min').groups, [])
})

test('assigns each metric and material to its own process in a mixed demand', () => {
  const demand = '6 英寸 PZT 刻蚀，速率 >70 nm/min；WIW≤5%。300 mm 基板 OTS 成膜，平均膜厚 20–30 nm，WIW（1σ）≤3%'
  assert.deepEqual(reviewProcessDemands(demand), {
    groups: [
      { process: 'etching', demand: '6 英寸 PZT 刻蚀\n速率 >70 nm/min\nWIW≤5%' },
      { process: 'deposition', demand: '300 mm 基板 OTS 成膜\n平均膜厚 20–30 nm\nWIW（1σ）≤3%' },
    ],
    ambiguous: false,
  })
  assert.deepEqual(reviewProcessDemands('PZT 刻蚀和成膜，WIW 2%'), { groups: [], ambiguous: true })
})

test('redirects a requirement only when the historical table has the same target and a measured value', () => {
  const quote = '刻蚀速率 >70 nm/min'
  const result = compareEtchingDemand(readEtchingCaseDocument([
    '## PZT｜NE550', '- 机台 6 英寸', '### 历史实测', '- 刻蚀速率 100 nm/min',
  ].join('\n')), `PZT 刻蚀，${quote}；刻蚀深度 ≥100 nm`)
  const entries = [{ process: 'etching' as const, libraryId: 'library', knowledgeId: 'source', result }]
  assert.ok(hasHistoricalMeasurement(entries, { label: '刻蚀速率', quote }))
  assert.equal(hasHistoricalMeasurement(entries, { label: '刻蚀深度', quote: '刻蚀深度 ≥100 nm' }), false)
  assert.equal(hasHistoricalMeasurement(entries, { label: '刻蚀速率', quote: '刻蚀速率 >75 nm/min' }), false)
  assert.equal(hasHistoricalMeasurement(entries, { label: '刻蚀速率', quote, context: { process: '成膜' } }), false)
})
