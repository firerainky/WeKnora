import { classifyTechnical } from './technicalGrade'
import {
  observationLabels,
  trendLabelKey,
  type TrendSnapshot,
  type TrendDimension,
  type TrendObservation,
} from './demandTrends'

export const layers = [
  { key: 'market', label: '市场关注', hint: '仅有方向或初步兴趣' },
  { key: 'technical', label: '明确技术需求', hint: '有具体任务或验收目标' },
  { key: 'purchase', label: '明确采购项目', hint: '预算落实、明确计划或实质谈判' },
] as const
export type Layer = (typeof layers)[number]['key']

// Historical snapshots lack B grades. Require positive evidence in the original
// excerpt, not a generated summary, a product checkbox or the old confirmed flag.
export function purchaseEvidence(quote: string) {
  const text = quote.normalize('NFKC').replace(/\s+/g, '')
  if (
    /未获批|未确定|未批准|尚无|没有采购|不计划|不考虑|暂缓|未决定|待批|没有明确|没有预算|未批|未落实|未落地|尚未|申请中|申請中|待定|未定|不确定|取消|暂停|中止|検討|可能|调研|如果|若|通过后|不足|缺口|予算不足|待审批|未通过|不采购|无采购|未下单|未签|見送り|不再|撤销/.test(
      text,
    )
  )
    return ''
  if (/预算已(?:获批|批|落实|确保|下达)|资金已经下发|予算(?:が降りた|充足|確保済)/.test(text)) return '预算落实'
  if (/正式招标|已发布招标|招标公告已发布|已下单|已签订采购合同|発注済/.test(text)) return '招标或下单'
  if (/价格交涉中|价格谈判中|価格交渉|ビジネス条件は合意済/.test(text)) return '商务谈判'
  if (
    /(?:\d+|一)台/.test(text) &&
    /購入する計画|導入することを決定|装置投資の計画|新規装置投資|選定必要|追加する予定|计划采购|确定采购|决定购买|确认购买|计划购买/.test(
      text,
    )
  )
    return '采购计划'
  return ''
}

function entry(item: TrendObservation) {
  const report = item.report
  const technical = classifyTechnical(report?.requirements.length ? report.requirements : [item.quote], report?.validation)
  const purchase = purchaseEvidence(report ? report.commercial.join('。') : item.quote)
  return { item, technical, purchase }
}
export function layerRows(snapshot: Pick<TrendSnapshot, 'demands'>) {
  return snapshot.demands.flatMap((d) => {
    if (d.needsReview && d.customerId) return []
    const customerId = d.customerId
    return d.observations
      .filter(
        (o) =>
          o.quote.trim() &&
          !/^(?:采购了|已购入|已采购|已购买|購入済|導入済)|售后维修|已交付|搬入業者|既存装置.{0,15}問題|既有设备故障|損失費用|现地维修/.test(
            o.quote.trim(),
          ),
      )
      .map(entry)
      .map((x) => ({
        ...x,
        purchase: customerId && !x.item.parties?.issue ? x.purchase : '',
        attribution: d.attribution,
        customerId,
        customer: d.customer || x.item.parties?.subject || '主体未明确',
        demandId: d.id,
      }))
  })
}
export type LayerRow = ReturnType<typeof layerRows>[number]
export function inLayer(rows: LayerRow[], key: Layer) {
  if (key === 'purchase') return rows.filter((r) => r.purchase)
  const specific = rows.filter((r) => r.technical.grade >= 'T2')
  if (key === 'technical') return specific
  const stronger = new Set([...specific, ...rows.filter((r) => r.purchase)].map((r) => r.demandId))
  return rows.filter((r) => r.technical.grade === 'T1' && !stronger.has(r.demandId))
}
export function customers(rows: LayerRow[]) {
  return new Set(rows.map((r) => r.customerId).filter(Boolean)).size
}
export function countLayer(rows: LayerRow[], layer: Layer) {
  return layer === 'purchase' ? customers(rows) : new Set(rows.map((r) => r.demandId)).size
}
export function directions(rows: LayerRow[], dim: TrendDimension, layer: Layer = 'purchase') {
  const groups = new Map<string, { label: string; rows: Set<LayerRow> }>()
  for (const row of rows) {
    for (const label of observationLabels(row.item, dim)) {
      const key = trendLabelKey(label)
      if (!key) continue
      if (!groups.has(key)) groups.set(key, { label, rows: new Set() })
      groups.get(key)!.rows.add(row)
    }
  }
  return [...groups.values()]
    .map(({ label, rows }) => ({ label, rows: [...rows], count: countLayer([...rows], layer) }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh'))
}
