import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as XLSX from 'xlsx'
import { experimentResult, field, readEtchingExperiments } from './etchingExperiments'

function workbook(demandRows: (string | number)[][], repeated = false) {
  const book = XLSX.utils.book_new()
  const records = XLSX.utils.aoa_to_sheet([
    ['实验记录｜模拟数据'],
    ['材料', '试验编号', '关联需求编号', '需求版本', '试验结果', '速率单位'],
    ['', '', '', '', 'Rate'],
    ['Si', 'T1', 'D1', 1, 0, 'nm/min'],
    [],
    ['Si', 'T2', 'D1', 2, '240 nm/min', 'nm/min'],
    ['Si', 'T3', 'D1', 3],
    ...(repeated ? [['Si', 'T1', 'D1', 1]] : []),
  ])
  XLSX.utils.book_append_sheet(book, records, '实验记录')
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ['需求编号', '版本', '客户 Spec 原文'], ...demandRows,
  ]), '客户需求')
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ['试验编号', '被刻蚀材料', '均匀性口径'],
    ['T1', 'Si', 'U1'], ['T1', 'Si', 'U2'],
  ]), '测量明细')
  return XLSX.write(book, { type: 'array', bookType: 'xlsx' })
}

test('associates exact demand versions and all measurement rows while preserving source rows and zero', () => {
  const data = readEtchingExperiments(workbook([['D1', 2, '新版'], ['D1', 1, '初版'], ['D2', 1, '待试验']]), '重命名.xlsx')
  const [first, second, third] = data.experiments
  assert.equal(data.simulated, true)
  assert.equal(first.source.row, 4)
  assert.equal(second.source.row, 6)
  assert.equal(field(first.demand!, '客户 Spec 原文'), '初版')
  assert.equal(field(second.demand!, '客户 Spec 原文'), '新版')
  assert.equal(third.demandStatus, '未找到对应需求版本')
  assert.deepEqual(first.measurements.map(row => row.row), [2, 3])
  assert.equal(experimentResult(first.source, 'Rate', '速率单位'), '0 nm/min')
  assert.equal(experimentResult(second.source, 'Rate', '速率单位'), '240 nm/min')
  assert.deepEqual(data.unlinkedDemands.map(row => field(row, '需求编号')), ['D2'])
})

test('does not propagate ambiguous demand or measurement records across repeated identifiers', () => {
  const data = readEtchingExperiments(workbook([['D1', 1, '初版'], ['D1', 1, '重复']], true), '刻蚀实验.xlsx')
  for (const item of data.experiments.filter(record => record.id === 'T1')) {
    assert.equal(item.demand, undefined)
    assert.equal(item.demandStatus, '需求编号及版本重复')
    assert.deepEqual(item.measurements, [])
  }
})
