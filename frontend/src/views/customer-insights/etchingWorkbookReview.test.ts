import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as XLSX from 'xlsx'
import { readEtchingWorkbookReview } from './etchingWorkbookReview'

const source = { id: 'chunk', knowledge_id: 'doc', knowledge_filename: '刻蚀数据.xlsx' }
const demand = 'InP光电子器件ICP刻蚀。侧壁垂直度≥90°、片内均一性≤2%、刻蚀速率≥2.0 μm/min，要求具备成熟量产工艺及Recipe支持。'

function fixture(materialHeader = '材料', rate = '1762nm/min') {
  const sheet = XLSX.utils.aoa_to_sheet([
    ['应用领域', '', materialHeader, '客户Spec要求', '', 'URCS Dome或现地调试结果', '', '', '', '', '机台'],
    ['', '', '', '要求', '图示', 'Rate', 'Etched Depth', 'Selectivity', 'SideWall Angle', '均匀性', '设备型号'],
    ['', '', '', '要求', '', '', '', '', '', '', '', 'Stage', 'Size', 'chip Or Wafer'],
    ['光学', '光通信', 'TFLN', '另一材料的规格', '', '59nm/min', '340nm', '', '66～75˚', '±3.5%', 'NLD-570'],
    ['', '激光器', 'InP', 'Etch Rate >200nm/min', '', rate, '1762nm', 'InP/PR: >10', '70～90˚',
      'WIW： ±4.04%\nWTW： ±0.22%', 'NE550', 'ESC', '3～4inch', 'Wafer'],
    ['MEMS', 'BAW', 'PZT', '', '', '2000nm/min', '', '', '90°', 'WIW： ±1%', 'NE550'],
  ])
  sheet['!merges'] = ['F2:F3', 'G2:G3', 'H2:H3', 'I2:I3', 'J2:J3', 'A4:A5'].map(XLSX.utils.decode_range)
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, '刻蚀对应汇总')
  return XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
}

test('reads the merged application and all six metrics from one physical Excel record', () => {
  const [row, ...others] = readEtchingWorkbookReview(fixture(), source, demand)
  assert.equal(others.length, 0)
  assert.deepEqual([row.row, row.material, row.model, row.application, row.stage, row.size, row.carrier],
    [5, 'InP', 'NE550', '光学 / 激光器', 'ESC', '3～4inch', 'Wafer'])
  assert.equal(row.source.id, undefined)
  assert.equal(row.source.source_locators?.[0].row_start, 5)
  assert.deepEqual(row.metrics.map(item => [item.id, item.cell, item.observed, item.customer]), [
    ['rate', 'F5', '1762nm/min', '≥2.0 μm/min'],
    ['depth', 'G5', '1762nm', ''],
    ['selectivity', 'H5', 'InP/PR: >10', ''],
    ['angle', 'I5', '70～90˚', '≥90°'],
    ['wiw', 'J5', '±4.04%', '≤2%'],
    ['wtw', 'J5', '±0.22%', ''],
  ])
  assert.equal(row.metrics[0].normalizedObserved, '1.762 μm/min')
  assert.match(row.metrics[0].assessment, /低 0.238/)
  assert.match(row.metrics[3].assessment, /仅上限到达目标/)
  assert.match(row.metrics[4].assessment, /高 2.04/)
  assert.equal(row.metrics[5].assessment, '本次需求未指定')
})

test('preserves a reported bound when converting the etch rate for display', () => {
  const [row] = readEtchingWorkbookReview(fixture('材料', '>2000nm/min'), source, demand)
  const rate = row.metrics.find(metric => metric.id === 'rate')
  assert.equal(rate?.normalizedObserved, '>2 μm/min')
  assert.equal(rate?.tone, 'neutral')
})

test('avoids positional inference for incompatible sheets or ambiguous requested materials', () => {
  assert.deepEqual(readEtchingWorkbookReview(fixture('错误列'), source, demand), [])
  assert.deepEqual(readEtchingWorkbookReview(fixture(), source, demand + ' 同时考虑PZT刻蚀。'), [])
  assert.deepEqual(readEtchingWorkbookReview(fixture(), source, 'InP ICP刻蚀，有兴趣。'), [])
  assert.deepEqual(readEtchingWorkbookReview(fixture(), source, '客户关注玻璃TiO2磁控溅射，均匀性≤2%。'), [])
})
