import { pendingReview, type TrendDemand, type TrendObservation, type TrendSnapshot } from './demandTrends'

export const linkReviewReason = '客户已确认，需区分独立需求与后续跟进'
const key = (v: string) =>
  v
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u200b-\u200f\ufeff]/g, '')
const overlaps = (a: string[], b: string[]) => a.some((x) => key(x) && b.some((y) => key(x) === key(y)))
const names = (o: TrendObservation, field: 'materials' | 'processes') =>
  o[field].filter((x) => o.source.kind === 'lead' || x.status === 'required').map((x) => x.name)
const diameter = (o: TrendObservation) =>
  o.quote.normalize('NFKC').match(/(\d+(?:\.\d+)?)\s*(?:inch(?:es)?|英寸|寸|インチ|["″])/i)?.[1]
const sameEvent = (a: TrendObservation, b: TrendObservation) =>
  a.source.kind === 'lead' &&
  b.source.kind === 'lead' &&
  a.source.documentId === b.source.documentId &&
  a.source.sheet === b.source.sheet &&
  !!a.source.date &&
  !!b.source.date &&
  Math.abs(Date.parse(a.source.date) - Date.parse(b.source.date)) <= 3 * 86400000

// Only revisit uncertain links. A common company or contact alone never establishes a match.
function followUp(a: TrendObservation, b: TrendObservation) {
  if (
    !overlaps(a.products, b.products) ||
    !overlaps(names(a, 'materials'), names(b, 'materials')) ||
    !overlaps(names(a, 'processes'), names(b, 'processes'))
  )
    return false
  if (diameter(a) && diameter(b) && diameter(a) !== diameter(b)) return false
  if (/独立项目|另一条线|新项目|另购|別案件|別ライン/.test(a.quote + b.quote)) return false
  if (sameEvent(a, b))
    return (
      key(a.quote).includes(key(a.materials[0].name)) &&
      key(b.quote).includes(key(b.materials[0].name)) &&
      !!diameter(a) &&
      diameter(a) === diameter(b) &&
      a.stage === 'interest' &&
      a.materials.length === 1 &&
      b.materials.length === 1 &&
      a.processes.length === 1 &&
      b.processes.length === 1
    )
  if (!a.report || b.source.kind !== 'lead' || !b.source.date || a.source.date < b.source.date) return false
  return [a.quote, ...a.report.context].some((text) =>
    b.materials.some((m) => key(text).includes(key(m.name)) && /重启|继续推进|恢复推进|重新启动|再開/.test(text)),
  )
}
function separateInquiry(a: TrendObservation, others: TrendObservation[]) {
  return (
    a.source.kind === 'lead' &&
    a.materials.length === 1 &&
    a.processes.length === 1 &&
    others.some(
      (b) =>
        b.source.id === a.source.id &&
        overlaps(a.products, b.products) &&
        overlaps(names(a, 'processes'), names(b, 'processes')) &&
        b.materials.length > 0,
    ) &&
    others.every((b) => !overlaps(names(a, 'materials'), names(b, 'materials')))
  )
}

export function applyTrendReview(snapshot: TrendSnapshot): TrendSnapshot {
  if (snapshot.reviewPolicy === 1) return snapshot
  const automatic = [...(snapshot.automatic ?? [])]
  const demands = [...snapshot.demands]
  const removed = new Set<string>()
  const known = new Map<string, Set<string>>()
  for (const d of demands)
    if (d.customerId) {
      const name = key(d.customer)
      if (!known.has(name)) known.set(name, new Set())
      known.get(name)!.add(d.customerId)
    }
  for (const [i, d] of demands.entries()) {
    if (!pendingReview(d) || d.observations.length !== 1) continue
    const o = d.observations[0],
      p = o.parties
    if (!p) continue
    function log(action: NonNullable<TrendSnapshot['automatic']>[number]['action'], reason: string) {
      automatic.push({ demand: d, action, reason })
    }
    if (d.customerId) {
      if (d.reviewReason !== linkReviewReason) continue
      const candidates = demands.filter(
        (x) => x.customerId === d.customerId && !x.needsReview && !removed.has(x.id),
      )
      const matches = candidates.filter(
        (x) =>
          !x.observations.some((y) => y.source.id === o.source.id) && x.observations.some((y) => followUp(o, y)),
      )
      if (matches.length === 1) {
        const target = matches[0]
        demands[demands.indexOf(target)] = {
          ...target,
          observations: [...target.observations, o].sort((a, b) => a.source.date.localeCompare(b.source.date)),
        }
        removed.add(d.id)
        log(
          '关联',
          o.report
            ? '原文明确项目重启，材料与工艺一致，合并跟进记录'
            : '同展会材料、工艺与晶圆尺寸一致，合并设备咨询',
        )
      } else if (
        !matches.length &&
        separateInquiry(
          o,
          candidates.flatMap((x) => x.observations),
        )
      ) {
        demands[i] = { ...d, needsReview: false, reviewReason: undefined }
        log('关联', '同一条登记中另有不同材料的独立咨询，分开统计')
      } else if (candidates.length === 1) {
        demands[i] = { ...d, comparisonId: candidates[0].id }
      }
      continue
    }
    if (p.subject && (key(p.subject) === key(p.contact) || key(p.subject) === key(p.unit))) continue
    if (!p.issue || d.reviewReason !== p.issue || p.issue === '归属冲突') continue
    if (
      o.report &&
      p.issue === '主体不明' &&
      !p.subject &&
      !o.report.requirements.length &&
      !o.report.validation.length &&
      !o.report.commercial.length &&
      /产业动态|产业基地动态|市场动态|行业动态|需长期跟进需求变化/.test(o.quote)
    ) {
      automatic.push({
        demand: { ...d, customer: '市场动态', attribution: '市场动态', needsReview: false },
        action: '分流',
        reason: '市场动态，未提出具体项目，不计入客户需求',
      })
      removed.add(d.id)
      continue
    }
    const name = o.source.company.trim()
    if (!name || /^(未知|待定|其他|不详|匿名|无|なし|不明|n\/?a|unknown|[-.?]+)$/i.test(key(name))) continue
    const joint = /[、,，;；/／]/.test(name)
    let attribution: Exclude<TrendDemand['attribution'], '市场动态'>,
      customer = name
    if (p.issue === '买方未具名' && p.subject && o.report && key(p.subject) === key(name)) {
      attribution = '需求单位'
      customer = p.subject
    } else if (o.source.kind === 'lead') {
      if (p.subject && key(p.subject) !== key(name)) continue
      if (p.issue === '代询') attribution = '代询单位'
      else if (p.issue === '买方未具名') attribution = '登记线索'
      else if (
        p.issue === '主体不明' &&
        !/代问|代询|代理商|最终用户|实际客户|并非|非本公司|顧客の顧客/.test(o.quote)
      )
        attribution = joint ? '联合登记' : '登记客户'
    }
    if (!attribution) continue
    const ids = known.get(key(customer))
    const single = attribution === '登记客户' || attribution === '需求单位'
    if (single && ids && ids.size > 1) continue
    const customerId = single ? (ids?.values().next().value ?? 'registered:' + key(customer)) : null
    const parties = {
      ...p,
      subject: customer,
      issue: attribution === '登记客户' || attribution === '联合登记' ? '' : p.issue,
    }
    const resolved = {
      ...d,
      customer,
      customerId,
      attribution,
      needsReview: false,
      reviewReason: undefined,
      observations: [{ ...o, parties }],
    }
    demands[i] = resolved
    automatic.push({
      demand: resolved,
      action: '归属',
      reason: {
        登记客户: '沿用原始登记名称，不扩写简称',
        联合登记: '保留联合登记，只统计事项，不拆分客户',
        登记线索: '保留登记线索，不推定实际采购方',
        代询单位: '保留代询单位，不推定最终客户',
        需求单位: '保留需求单位，另有采购方，不计入采购项目',
      }[attribution],
    })
  }
  return { ...snapshot, reviewPolicy: 1, demands: demands.filter((d) => !removed.has(d.id)), automatic }
}
