import assert from 'node:assert/strict'
import test from 'node:test'
import { compareEtchingDemand, readEtchingCaseDocument } from './processComparison'
import { findHistoricalTarget, reviewProcessDemands } from './reviewHistoricalMeasurements'
import { buildTechnicalReviewRows } from './technicalReviewRows'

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

test('matches the unique target even when its measurement is missing', () => {
  const quote = '刻蚀速率 >70 nm/min'
  const result = compareEtchingDemand(readEtchingCaseDocument([
    '## PZT｜NE550', '- 机台 6 英寸', '### 历史实测', '- 刻蚀速率 100 nm/min',
  ].join('\n')), `PZT 刻蚀，${quote}；刻蚀深度 ≥100 nm`)
  const entries = [{ process: 'etching' as const, libraryId: 'library', knowledgeId: 'source', result }]
  assert.deepEqual(findHistoricalTarget(entries, { label: '刻蚀速率', quote }), { group: 0, index: 0 })
  assert.deepEqual(findHistoricalTarget(entries, { label: '刻蚀深度', quote: '刻蚀深度 ≥100 nm' }), { group: 0, index: 1 })
  assert.equal(findHistoricalTarget(entries, { label: '刻蚀速率', quote: '刻蚀速率 >75 nm/min' }), undefined)
  assert.equal(findHistoricalTarget(entries, { label: '刻蚀速率', quote, context: { process: '成膜' } }), undefined)
  assert.equal(findHistoricalTarget([...entries, ...entries], { label: '刻蚀速率', quote }), undefined)
})

test('the result shows one row per requested metric with historical and capability sources together', () => {
  const quote = '刻蚀速率 ≥70 nm/min'
  const demand = `PZT 刻蚀，${quote}、侧壁垂直度≥90°`
  const cases = readEtchingCaseDocument([
    '## PZT｜NE550', '### 历史实测', '- 刻蚀速率 100 nm/min',
    '## PZT｜NE780', '### 历史实测', '- 刻蚀速率 60 nm/min',
  ].join('\n'))
  const result = compareEtchingDemand(cases, demand)
  const entries = [{ process: 'etching' as const, libraryId: 'library', knowledgeId: 'source', result }]
  const requirements = [
    { label: '刻蚀速率', quote, source_id: 1, evidence: { source_id: 2, model: 'NE550', quote: '规格', conditions: '待确认' } },
    { label: '侧壁垂直度', quote: '侧壁垂直度≥90°', source_id: 1 },
    { label: '重复性', quote: '需确认批次重复性', source_id: 1 },
  ]
  const rows = buildTechnicalReviewRows(entries, requirements)
  assert.deepEqual(rows.map(row => row.label), ['刻蚀速率', '侧壁垂直度', '重复性'])
  assert.equal(rows[0].target, '≥70 nm/min')
  assert.deepEqual(rows[0].readings.map(reading => reading.value), ['100 nm/min', '60 nm/min'])
  assert.equal(rows[0].judgment.label, '实测结论不一')
  assert.equal(rows[0].requirements[0].evidence?.source_id, 2)
  assert.equal(rows[1].judgment.label, '缺实测')
})
