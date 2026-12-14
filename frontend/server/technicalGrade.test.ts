import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classifyTechnical } from '../src/views/customer-insights/technicalGrade'
import { finalize, type Decision } from './demandQualification'

const examples = {
  T0: ['预算申请中', '仅交换名片', '交期要求 3 个月', '报价降低 10%'],
  T1: ['SiC 刻蚀 8寸', '300mm晶圆刻蚀', 'PVD设备，年内购买2台', 'NLD装置の資料を送付', '预约刻蚀演示'],
  T2: [
    '提升刻蚀速率',
    '竞品均匀性2%，我方3%，需改善',
    '客户不要求膜厚100nm',
    '基板温度暂定250℃',
    '薄膜均匀性只能保证2.5%',
    '实测深度为30μm',
    'チャンバー追加の見積',
    '降低刻蚀损伤',
    '均匀性≤2%，不作为验收条件',
  ],
  T3: [
    '客户要求损伤层厚度 ≤ 5 nm',
    '验收约定显微镜下不得有裂纹',
    '客户要求均匀性≤2%，我司目前只能达到3%',
    '我司实测3%，客户要求均匀性≤2%',
    '深さは100um',
    '400gガラスも対応必要',
    '客户要求 etch rate ≥ 2 μm/min',
    '均匀性保证2%，客户认可',
  ],
}
for (const [grade, quotes] of Object.entries(examples)) {
  test('technical boundary ' + grade, () => {
    for (const quote of quotes) {
      const result = classifyTechnical([quote])
      assert.equal(result.grade, grade, quote)
      assert.equal(result.quote, quote)
    }
  })
}
test('only item-local evidence can establish a target', () => {
  const row: Decision = {
    id: 'x',
    route: '项目',
    previous: null,
    items: ['客户要求均匀性≤2%', '硅刻蚀设备'].map((q) => ({
      title: '报价与验收',
      technical: 'T3',
      business: 'B3',
      state: '正常',
      validation: '未见',
      relation: '独立',
      prior: null,
      evidence: [q],
    })),
  }
  const out = finalize(
    [
      {
        id: 'x',
        customer: '甲',
        kind: '营业',
        date: '2026-01-01',
        fields: { 正文: row.items.map((i) => i.evidence[0]).join('。') },
      },
    ],
    [row],
  )
  assert.deepEqual(
    out[0].items.map((i) => i.technical),
    ['T3', 'T1'],
  )
  assert.equal(out[0].route, '项目')
})

test('a controlled temperature range is a target only with customer evidence', () => {
  for (const text of ['客户要求25-350度可调', '温度范围 25 至 350 ℃ 可调', '客户要求 25–350°C 可调'])
    assert.equal(classifyTechnical([text]).grade, 'T3', text)
  for (const text of ['我方温度25-350度可调', '竞品温度25-350度可调', '客户不要求25-350度可调'])
    assert.notEqual(classifyTechnical([text]).grade, 'T3', text)
})
