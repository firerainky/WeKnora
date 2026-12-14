import { applyTrendReview, linkReviewReason } from '../src/views/customer-insights/trendReview'
import type { TrendDemand, TrendSnapshot } from '../src/views/customer-insights/demandTrends'
import type { TrendRecord } from './customerTrendModel'
import { digest } from './customerArchiveModel'

// Preserve location, campus, division and legal suffix. No fuzzy identity joins.
const key = (v: string) =>
  v
    .normalize('NFKC')
    .replace(/[\s\u200b-\u200f\ufeff]/g, '')
    .toLowerCase()
const intermediary =
  /代理商|贸易公司|貿易|商社|经销商|代客|代问|受托|受託|委託|委托|顾客的顾客|客户的客户|顾客之顾客|顧客の顧客|下游客户|终端客户|代购|采购方为|购买方为|非本公司|中间商|第三方采购|校外公司/
const unknown = /^(?:未知|不详|未定|未确认|匿名|待定|不明|暂无|无|其他|なし|n\/?a|unknown|[-.?]+)$/i
const stock = /出荷|現地|既存装置|社内試験|検収|搬入|验收|出货|安装|交付|维修|售后/
const expansion = /新购|新采购|扩产|增购|复购|新项目|另购|新規購入|追加購入|増設|追加投資/

// A conditional invitation to a future review is progress on the underlying
// validation. Keep the original quotes without assigning its targets to a site.
export function attachReportFollowUps(snapshot: TrendSnapshot): TrendSnapshot {
  const primary = new Map<string, TrendDemand[]>()
  const additions = new Map<string, string[]>()
  const folded = new Set<string>()
  for (const d of snapshot.demands) {
    if (d.needsReview || !d.customerId) continue
    for (const o of d.observations) {
      if (!o.report?.requirements.length) continue
      if (!primary.has(o.source.id)) primary.set(o.source.id, [])
      primary.get(o.source.id)!.push(d)
    }
  }
  for (const d of snapshot.demands) {
    if (d.needsReview || !d.customerId || d.observations.length !== 1) continue
    const o = d.observations[0],
      r = o.report
    if (
      !r ||
      r.requirements.length ||
      !r.validation.length ||
      o.stage !== 'interest' ||
      !r.model ||
      /[&,、，;；]/.test(r.model)
    )
      continue
    const candidates = primary.get(o.source.id) ?? []
    if (candidates.length !== 1 || candidates[0].customerId !== d.customerId) continue
    if (
      !/(?:待|等|如果|若).{0,25}(?:验证|打样|测试|评估).{0,18}(?:后|通过|结果).{0,20}(?:参与|检讨|交流|讨论)/.test(
        o.quote,
      )
    )
      continue
    if (
      /预算|招标|下单|交期|签约|采购|购买|设备选型|台数|[一二三四0-9]台/.test([o.quote, ...r.commercial].join(' '))
    )
      continue
    const parent = candidates[0].observations.find((p) => p.source.id === o.source.id)!
    const anchors = o.quote.match(/[A-Za-z][A-Za-z0-9-]{1,}/g) ?? []
    if (
      !anchors.some((term) =>
        [parent.title, parent.quote, ...parent.report!.requirements, ...parent.report!.validation]
          .join(' ')
          .includes(term),
      )
    )
      continue
    additions.set(parent.id, [
      ...(additions.get(parent.id) ?? []),
      o.quote,
      ...r.validation,
      ...r.commercial,
      ...r.context,
    ])
    folded.add(d.id)
  }
  if (!folded.size) return snapshot
  return {
    ...snapshot,
    demands: snapshot.demands
      .filter((d) => !folded.has(d.id))
      .map((d) => ({
        ...d,
        observations: d.observations.map((o) => {
          const extra = additions.get(o.id)
          if (!o.report || !extra) return o
          return { ...o, report: { ...o.report, followUp: [...new Set(extra)] } }
        }),
      })),
  }
}

export function resolveTrendReview(snapshot: TrendSnapshot, records: TrendRecord[]): TrendSnapshot {
  if (snapshot.automatic) return snapshot
  snapshot = attachReportFollowUps(snapshot)
  const source = new Map(records.map((r) => [r.source.id, r]))
  const owners = new Map<string, Map<string, string>>()
  const register = (name: string, id: string, label: string) => {
    if (!key(name)) return
    if (!owners.has(key(name))) owners.set(key(name), new Map())
    owners.get(key(name))!.set(id, label)
  }
  for (const d of snapshot.demands)
    if (d.customerId) {
      register(d.customer, d.customerId, d.customer)
    }
  const parties = new Set([...owners.keys(), ...records.map((r) => key(r.source.company)).filter(Boolean)])
  const automatic: NonNullable<TrendSnapshot['automatic']> = []
  const demands: TrendDemand[] = []
  const identical = new Map<string, TrendDemand>()
  function fingerprint(d: TrendDemand) {
    if (!d.customerId || d.observations.length !== 1) return
    const o = d.observations[0],
      r = source.get(o.source.id)
    if (!r || !o.source.date || o.source.kind !== 'report' || !r.fields.details || !o.quote.trim()) return
    return digest(
      JSON.stringify([
        d.customerId,
        r.source.date,
        r.source.documentId,
        r.source.sheet,
        r.fields,
        r.attendees,
        o.quote,
        o.title,
        o.stage,
        o.progress,
      ]),
    )
  }
  for (const d of snapshot.demands) {
    const hash = fingerprint(d)
    if (hash && (!identical.has(hash) || !d.needsReview)) identical.set(hash, d)
  }
  for (const d of snapshot.demands) {
    if (d.customerId && !d.needsReview) {
      demands.push(d)
      continue
    }
    const hold = (reviewReason: string) => demands.push({ ...d, reviewReason })
    const o = d.observations[0],
      r = o && source.get(o.source.id)
    if (
      !r ||
      d.observations.length !== 1 ||
      r.source.documentId !== o.source.documentId ||
      r.source.kind !== o.source.kind ||
      r.source.company !== o.source.company ||
      r.source.date !== o.source.date ||
      r.source.sheet !== o.source.sheet ||
      r.source.row !== o.source.row
    ) {
      hold('缺少唯一对应的原始记录')
      continue
    }
    const f = r.fields
    const text = [f.purpose, f.details, f.conclusion, f.issues, f.notes].join(' ')
    const report = r.source.kind === 'report'
    const name = r.source.company.trim()
    const notes = String(f.notes ?? '').trim()
    if (
      (report &&
        /已受注|已成交|售后服务/.test(String(f.activity)) &&
        stock.test(text) &&
        /出荷|検収|既存|現地|現場|搬入|社内|验收|交付|售后|现场确认|维修|安装/.test(o.quote + ' ' + o.title) &&
        !expansion.test(text + ' ' + o.title)) ||
      (!report && /^(?:下周访问|仅交换名片|プロセス秘密|なし|无需求|无)[。!]?$/.test(notes))
    ) {
      automatic.push({
        demand: d,
        action: '分流',
        reason: report ? '已受注的履约或现场确认' : '仅联络或未披露技术任务',
      })
      continue
    }
    if (d.customerId) {
      const hash = fingerprint(d),
        other = hash && identical.get(hash)
      if (other && other.id !== d.id && other.observations[0].source.id !== o.source.id) {
        automatic.push({
          demand: d,
          action: '重复',
          reason: '同日同客户，报告各字段与事项一致，保留第 ' + other.observations[0].source.row + ' 行',
        })
        continue
      }
      hold(linkReviewReason)
      continue
    }
    if (d.needsReview) {
      hold(d.reviewReason || '客户归属与事项关联均需确认')
      continue
    }
    if (!name || unknown.test(key(name)) || key(name).length < 2 || /[、;；/]/.test(name)) {
      hold('登记客户不明确')
      continue
    }
    if (
      intermediary.test(name + ' ' + text) ||
      /贸易|代理店|代理販売|最终用户为|购买方是|采购方是|他社案件|案件.*商談/.test(name + ' ' + text)
    ) {
      hold('涉及中间方或另有实际使用方')
      continue
    }
    if (report && key(String(f.endCustomer ?? '')) !== key(name)) {
      hold('客户与最终客户不一致或未填')
      continue
    }
    if (!report && !notes) {
      hold('缺少客户需求备注')
      continue
    }
    if (d.customer && key(d.customer) !== key(name)) {
      hold('提取客户与原表不一致')
      continue
    }
    const matches = owners.get(key(name))
    if ((matches?.size ?? 0) > 1) {
      hold('同名客户对应多个档案')
      continue
    }
    if (
      !matches &&
      [...parties].some(
        (n) => n !== key(name) && (n.startsWith(key(name)) || (owners.has(n) && key(name).startsWith(n))),
      )
    ) {
      hold('简称、院系或分支机构需核实')
      continue
    }
    const [customerId, customer] = matches ? [...matches][0] : [digest('trend-party:' + key(name)), name]
    const resolved = { ...d, customer, customerId }
    const hash = fingerprint(resolved)
    const original = hash && identical.get(hash)
    if (original && original.observations[0].source.id !== o.source.id) {
      automatic.push({
        demand: d,
        action: '重复',
        reason: '同日同客户，报告各字段与事项一致，保留第 ' + original.observations[0].source.row + ' 行',
      })
      continue
    }
    if (hash) identical.set(hash, resolved)
    demands.push(resolved)
    automatic.push({
      demand: resolved,
      action: '归属',
      reason: report ? '原表客户与最终客户一致' : '展会登记企业，备注未指向其他主体',
    })
  }
  return applyTrendReview({ ...snapshot, demands, automatic })
}
