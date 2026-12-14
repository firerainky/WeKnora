import type { KnowledgeReferenceLike } from '@/utils/referenceSources'
import type { ArchivedCompany } from './customerArchive'
import { buildCustomerProfile, type CustomerActivity } from './customerProfile'
import type { SalesReport } from './salesReports'
import type { SemiconLead } from './semiconLeads'

type ManualRequirement = { company: string; text: string }
export type ReviewReference =
  | { kind: 'lead'; row: SemiconLead }
  | { kind: 'report'; row: SalesReport }
  | { kind: 'manual'; input: ManualRequirement }
  | { kind: 'capability'; item: KnowledgeReferenceLike }

type Quote = { source_id: number; quote: string }
type NumericComparison = { target: string; observed: string }
export const reviewContextFields = [
  { key: 'metric', label: '指标对象' },
  { key: 'material', label: '材料' },
  { key: 'substrate', label: '基板' },
  { key: 'process', label: '工艺' },
  { key: 'measurement', label: '测量口径' },
] as const
type ReviewContext = Partial<Record<typeof reviewContextFields[number]['key'], string>>
export type ReviewEvidence = Quote & {
  model: string
  conditions: string
  context?: ReviewContext | null
  comparison?: NumericComparison | null
}
export type ReviewRequirement = Quote & {
  label: string
  context?: ReviewContext | null
  evidence?: ReviewEvidence | null
  related_source_id?: number
}
export type TechnicalReview = {
  requirements: ReviewRequirement[]
  questions: string[]
  needs_clarification?: boolean
  partial_response?: boolean
}

const clip = (text: string, limit: number) => Array.from(text.trim()).slice(0, limit).join('')
const unique = (items: string[]) => [...new Set(items.filter(Boolean))]

export function reviewSourceExcerpt(activity: CustomerActivity) {
  if (activity.kind === 'lead') {
    const { notes, field, products } = activity.source
    return [clip(notes, 2500), clip(field, 150), clip(products.join('、'), 250)].filter(Boolean).join('\n')
  }
  const { issues, purpose, details, conclusion, application, model } = activity.source
  return [clip(details, 1250), clip(issues, 400), clip(purpose, 350), clip(conclusion, 650), clip(application, 200), clip(model, 120)]
    .filter(Boolean).join('\n')
}

type ReviewTopic = { key: string; title: string; conditions: string[]; records: CustomerActivity[] }

export function reviewTopics(company: ArchivedCompany): ReviewTopic[] {
  const byId = new Map(buildCustomerProfile(company).activities.map(activity => [activity.id, activity]))
  return company.demands.map((demand, index) => ({
    key: `demand:${index}`,
    title: demand.title,
    conditions: demand.conditions,
    records: unique(demand.source_ids).flatMap(id => {
      const activity = byId.get(id)
      return activity ? [activity] : []
    }),
  }))
}

const physicalValue = /[0-9]\s*(?:nm|[μµu]m|mm|℃|°c|°|度(?:以上|以下)?|mTorr|MPa|kPa|Pa|sccm|kW|eV|Å)(?![a-z])/i
const processMetric = /(?:均[一匀勻](?:性|度)|折射率|纯度|选择比|粗糙度|透过率|应力|刻蚀速率|沉积速率|エッチング(?:速度|レート)|均一性|uniformity|etch\s*rate|selectivity|roughness|thickness)(?:指标|要求|目标值|目标|需达到|为|[ \t:：])*[<>≤≥±≈=]*[ \t]*[0-9]/i
const specificCondition = /(?:侧壁|膜层|薄膜|晶圆|基板|掩膜|腔体)[^\r\n。；;]{0,12}(?:无沉积|无副产物|脱落|开裂|崩边|残胶|腐蚀|漏气)|(?:掩膜|mask)[^\r\n。；;]{0,12}(?:Cr\s*\+\s*Ni|SiO2|光刻胶)/i

export function hasConcreteReviewCondition(text: string) {
  const normalized = text.normalize('NFKC')
  return physicalValue.test(normalized) || processMetric.test(normalized) || specificCondition.test(normalized)
}

const missingCondition = '需补充至少一项可对照的技术指标或具体技术问题，例如目标刻蚀深度、均匀性指标或已观察到的工艺缺陷。'

export function reviewBlocker(input: ReviewTopic | ManualRequirement): string {
  if ('records' in input) {
    if (!input.records.length) return '这条已保存需求缺少关联的线索或营业报告原文。'
    if (!hasConcreteReviewCondition([input.title, ...input.conditions].join('\n'))) return missingCondition
    return input.records.slice(0, 8).some(record => hasConcreteReviewCondition(reviewSourceExcerpt(record)))
      ? '' : '已保存需求的关联原文里缺少可核对的技术条件。'
  }
  return hasConcreteReviewCondition(input.text) ? '' : missingCondition
}

export function countReviewableDemands(company: ArchivedCompany) {
  return reviewTopics(company).filter(topic => !reviewBlocker(topic)).length
}

export function reviewDemandText(input: ReviewTopic | ManualRequirement) {
  return 'records' in input ? [input.title, ...input.conditions].join('\n') : input.text
}

// Historical reports retain their original evidence and threshold checks.
const units = {
  'μm/min': ['rate', 1], 'nm/min': ['rate', 0.001], 'μm/s': ['rate', 60], 'nm/s': ['rate', 0.06],
  'mm': ['length', 1000], 'μm': ['length', 1], 'nm': ['length', 0.001],
  '%': ['percent', 1], '°': ['angle', 1],
} as const

function measurement(text: string) {
  const match = /^(≥|≤|>=|<=|>|<|±)?\s*(-?\d+(?:\.\d+)?)\s*(μm\/min|nm\/min|μm\/s|nm\/s|mm|μm|nm|%|°)?$/i.exec(
    text.normalize('NFKC').replace(/[µu]m/gi, 'μm').trim(),
  )
  if (!match || !Number.isFinite(Number(match[2]))) return
  const unit = match[3]?.toLowerCase() as keyof typeof units | undefined
  const [dimension, scale] = unit ? units[unit] : ['unitless', 1] as const
  return { operator: match[1] || '', value: Number(match[2]) * scale, dimension }
}

// A witness must be a complete value, rather than a substring of a range or
// a more precise number. The source quote itself has already been checked.
function valueInQuote(quote: string, raw: string) {
  const value = raw.trim()
  for (const match of quote.matchAll(new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))) {
    const before = quote.slice(0, match.index).normalize('NFKC').trimEnd()
    const after = quote.slice(match.index + value.length).normalize('NFKC')
    if (measurement(value)?.dimension === 'unitless' && /^\s*(?:[μµ%°℃Å]|(?:nm|um|mm|cm|pa|mTorr|sccm|kw|ev)\b)/i.test(after)) continue
    if (!/(?:[\d.≥≤=<>±–—~～−-]|至|到|不低于|不高于|超过|低于|约|\bto|\bapprox\.?)$/i.test(before) &&
      !/^[a-z/]|^\s*(?:[\d±～~–—−-]|至|到|to\b)|^\.\d/i.test(after)) return true
  }
  return false
}

const uniformity = /均一性|均匀性|均勻性|uniformity|\b(?:WIW|WTW)\b/i
const opticalMetric = /折射率|消光系数|消衰係数|透过率|透過率|反射率|refractive\s+index|extinction\s+coefficient|transmittance|reflectance/i
const unspecifiedUniformity = /^(?:(?:片内|片內|片间|片間)?均[一匀勻]性|uniformity|(?:within[- ]wafer|wafer[- ]to[- ]wafer)\s+uniformity|WIW|WTW)$/i
const genericMaterial = /^(?:材料|基板|晶[圆圓]|金属|氧化物|薄膜|material|substrate|wafer|metal|oxide|film)$/i
function normalizedContext(key: typeof reviewContextFields[number]['key'], value: string) {
  const normalized = value.normalize('NFKC').trim().replace(/\s+/g, ' ')
  // Case can change a material formula, for example Co and CO.
  return key === 'material' || key === 'substrate' ? normalized : normalized.toLowerCase()
}

export function reviewContextIssue(row: ReviewRequirement) {
  const evidence = row.evidence
  if (!evidence) return ''
  const demandScope = row.context
  const evidenceScope = evidence.context
  const optical = opticalMetric.test(row.label) || opticalMetric.test(demandScope?.metric || '')
  const sensitive = optical || uniformity.test(row.label) || uniformity.test(demandScope?.metric || '')
  const wavelength = /\d\s*(?:nm|[μµu]m|Å)(?![a-z])/i
  const missing: string[] = []
  const different: string[] = []
  for (const { key, label } of reviewContextFields) {
    const required = key === 'metric' || key === 'material' || key === 'process' || (key === 'measurement' && sensitive)
    const expected = demandScope?.[key]
    const observed = evidenceScope?.[key]
    if (!required && !expected && !observed) continue
    if (!expected || !observed || (key === 'material' && (genericMaterial.test(expected) || genericMaterial.test(observed))) ||
      (key === 'metric' && (unspecifiedUniformity.test(expected) || unspecifiedUniformity.test(observed))) ||
      (key === 'measurement' && optical && (!wavelength.test(expected) || !wavelength.test(observed)))) {
      missing.push(label)
    } else if (normalizedContext(key, expected) !== normalizedContext(key, observed)) {
      different.push(label)
    }
  }
  return [
    missing.length ? `待补充${missing.join('、')}` : '',
    different.length ? `${different.join('、')}与证据口径不同，需核对可比性` : '',
  ].filter(Boolean).join('。')
}

export function reviewJudgment(row: ReviewRequirement) {
  const evidence = row.evidence
  if (!evidence) return row.related_source_id ? '待核对' : '缺资料'
  const comparison = evidence.comparison
  if (!comparison || reviewContextIssue(row) || !valueInQuote(row.quote, comparison.target) || !valueInQuote(evidence.quote, comparison.observed)) return '待验证'
  const target = measurement(comparison.target)
  const observed = measurement(comparison.observed)
  if (!target || !observed || target.dimension !== observed.dimension ||
    (observed.operator && observed.operator !== '±')) return '待验证'

  const withinWafer = /\bWIW\b|片内|片內|within[- ]wafer/i
  const waferToWafer = /\bWTW\b|片间|片間|wafer[- ]to[- ]wafer/i
  if (target.dimension === 'percent' && (uniformity.test(row.quote) || uniformity.test(row.label) || observed.operator === '±')) {
    const sameMethod = (method: RegExp, other: RegExp) =>
      method.test(row.quote) && method.test(evidence.quote) && !other.test(row.quote) && !other.test(evidence.quote)
    if (!sameMethod(withinWafer, waferToWafer) && !sameMethod(waferToWafer, withinWafer)) return '待验证'
  }
  if (target.dimension === 'unitless' && !opticalMetric.test(row.context?.metric || '')) return '待验证'
  const delta = observed.value - target.value
  const ordered = Math.abs(delta) <= Math.max(1, Math.abs(target.value)) * 1e-12 ? 0 : delta
  const meets = target.operator === '≥' || target.operator === '>=' ? ordered >= 0
    : target.operator === '≤' || target.operator === '<=' || target.operator === '±' ? ordered <= 0
      : target.operator === '>' ? ordered > 0 : target.operator === '<' ? ordered < 0 : undefined
  return meets == null ? '待验证' : meets ? '已有达标证据' : '现有实测未达标'
}
