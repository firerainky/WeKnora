import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareEtchingDemand, comparisonRowGroups, readEtchingCaseDocument } from './processComparison'

const records = readEtchingCaseDocument([
  '# 刻蚀数据',
  '## PZT（锆钛酸铅）｜NE550',
  '',
  '- 机台 NE550；Stage ESC；尺寸字段 6inch；样品类型 Wafer。',
  '### 历史实测',
  '- 刻蚀速率 126.5 nm/min；选择比 PZT/PR = 0.46；片内均匀性 WIW ±4.49%。',
  '### 历史客户要求',
  '- 刻蚀速率 >70 nm/min；选择比更大。',
  '### 样品结构与截面图',
  '仅 PZT 的截面图。',
  '![PZT](data:image/png;base64,AAAA)',
  '## P-GaN（p 型氮化镓）｜uGmni-200E',
  '- 机台 uGmni-200E；尺寸字段 6inch；样品类型 wafer。',
  '### 历史实测',
  '- 刻蚀深度 80～110 nm；AlGaN 损失 <2 nm。',
  '- GaN/AlGaN 选择比原文为 `20（～60)`。',
  '### 样品结构与截面图',
  'P-GaN 截面。',
  '![P-GaN](data:image/jpeg;base64,BBBB)',
  '## InP（磷化铟）｜NE550',
  '- 机台 NE550；尺寸字段 3～4inch；样品类型 wafer。',
  '### 历史实测',
  '- 刻蚀速率 1762 nm/min；选择比 InP/PR >10。',
].join('\n'))

test('matches the material in Chinese and compares independently sourced metrics and pictures', () => {
  const result = compareEtchingDemand(records, '6 英寸锆钛酸铅刻蚀，刻蚀速率 >70 nm/min；选择比 PZT/PR >0.5；片内均匀性（WIW） <5%')
  assert.equal(result.cases.length, 1)
  const [match] = result.cases
  assert.equal(match.item.model, 'NE550')
  assert.equal(match.item.pictures[0].caption, '仅 PZT 的截面图。')
  assert.equal(match.item.pictures.length, 1)
  assert.match(match.item.historicalRequirements, />70/)
  assert.deepEqual(match.rows.map(row => row.judgment.label), ['数值满足', '数值未满足', '口径待确认'])
  assert.match(match.rows[2].observed, /4\.49%/)
})

test('handles unit conversion and observed bounds without treating them as exact values', () => {
  const inp = compareEtchingDemand(records, '4 inch InP 刻蚀；刻蚀速率 ≥1.7 μm/min；InP/PR >10')
  assert.deepEqual(inp.cases[0].rows.map(row => row.judgment.label), ['数值满足', '数值满足'])
  const harder = compareEtchingDemand(records, 'InP 刻蚀；InP/PR >15')
  assert.equal(harder.cases[0].rows[0].judgment.label, '口径待确认')
  const gan = compareEtchingDemand(records, 'P-GaN 刻蚀，刻蚀深度 75～120 nm、GaN/AlGaN >20、AlGaN 损失 ≤2 nm、WIW <4%')
  assert.deepEqual(gan.cases[0].rows.map(row => row.judgment.label), ['数值满足', '口径待确认', '数值满足', '缺实测'])
  assert.match(gan.cases[0].rows[1].observed, /20（～60\)/)
})

test('keeps dissimilar material, size, and selectivity directions from becoming positive evidence', () => {
  assert.equal(compareEtchingDemand(records, 'GaN 刻蚀深度 >100 nm').cases.length, 0)
  assert.equal(compareEtchingDemand(records, 'GaN 成膜').cases.length, 0)
  assert.equal(compareEtchingDemand(records, 'PZT 和 InP 刻蚀，速率 >70 nm/min').cases.length, 0)
  for (const demand of ['PZT；选择比 PR/PZT >0.4', 'PZT；选择比 >0.4', '4 英寸 PZT；速率 >70 nm/min', 'PZT 裸片；速率 >70 nm/min', 'NLD-570 PZT；速率 >70 nm/min']) {
    assert.equal(compareEtchingDemand(records, demand).cases[0].rows[0].judgment.label, '口径待确认', demand)
  }
})

test('shows available measured metrics for a material-only query', () => {
  const result = compareEtchingDemand(records, '磷化铟')
  assert.equal(result.cases[0].item.material, 'InP')
  assert.deepEqual(result.cases[0].rows.map(row => row.judgment.label), ['待补充目标', '待补充目标'])
  assert.deepEqual(comparisonRowGroups(result.targets, result.cases[0]).map(group => [
    group.key, ...group.rows.map(row => row.judgment.label),
  ]), [['supplemental', '本次未要求', '本次未要求']])
  assert.throws(() => readEtchingCaseDocument('## unrelated'), /未找到可读取/)
})

test('shows requested etch metrics first and only available unrequested measurements below', () => {
  const { cases, targets } = compareEtchingDemand(records, 'PZT 刻蚀，刻蚀深度 ≥100 nm；刻蚀速率 >70 nm/min')
  const [requested, supplemental] = comparisonRowGroups(targets, cases[0])
  assert.deepEqual(requested.rows.map(row => row.judgment.label), ['缺实测', '数值满足'])
  assert.deepEqual(supplemental.rows.map(row => [row.label, row.target, row.judgment.label]), [
    ['选择比', '', '本次未要求'], ['片内均匀性（WIW）', '', '本次未要求'],
  ])
  assert.match(supplemental.rows[0].observed, /0\.46/)
})
