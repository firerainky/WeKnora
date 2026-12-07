import type { KnowledgeReferenceLike } from '@/utils/referenceSources'
import type { ArchivedCompany } from './customerArchive'
import { buildCustomerProfile, type CustomerActivity } from './customerProfile'
import type { SalesReport } from './salesReports'
import type { SemiconLead } from './semiconLeads'

export type ManualRequirement = { kind: 'unrecorded' | 'hypothetical'; company: string; text: string }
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

const manualTitle = (input: ManualRequirement) => input.kind === 'hypothetical' ? '手动输入 · 设想需求' : '手动输入 · 尚未录入的真实需求'

export function reviewDemandText(input: ReviewTopic | ManualRequirement) {
  return 'records' in input ? [input.title, ...input.conditions].join('\n') : input.text
}

export function reviewSearchQuery(input: ReviewTopic | ManualRequirement) {
  const text = 'records' in input ? [input.title, ...input.conditions.filter(hasConcreteReviewCondition)].join(' ') : input.text
  return clip(text.replace(/\s+/g, ' '), 440)
}

export type ReviewRequest = {
  subject: string
  input_kind: 'archive' | ManualRequirement['kind']
  saved_conditions?: string[]
  sources: QuoteSource[]
}
type QuoteSource = { id: number; kind: ReviewReference['kind']; title: string; excerpt: string }

export function prepareReview(input: ReviewTopic | ManualRequirement, capabilities: KnowledgeReferenceLike[]) {
  const references: ReviewReference[] = []
  const sources: QuoteSource[] = []
  function add(reference: ReviewReference, title: string, excerpt: string) {
    sources.push({ id: references.push(reference), kind: reference.kind, title: clip(title, 240), excerpt: clip(excerpt, 3000) })
  }
  if ('records' in input) {
    for (const activity of input.records.slice(0, 8)) {
      const reference: ReviewReference = activity.kind === 'lead'
        ? { kind: 'lead', row: activity.source }
        : { kind: 'report', row: activity.source }
      add(reference, `${activity.source.sheet} · 第 ${activity.source.row} 行`, reviewSourceExcerpt(activity))
    }
  } else {
    add({ kind: 'manual', input }, manualTitle(input), input.text)
  }
  for (const item of capabilities.filter(item => item.knowledge_id && item.content?.trim()).slice(0, 4)) {
    add({ kind: 'capability', item }, item.knowledge_filename || item.knowledge_title || '设备工艺资料', item.content || '')
  }
  const request: ReviewRequest = {
    subject: 'records' in input ? clip(input.title, 300) : manualTitle(input),
    input_kind: 'records' in input ? 'archive' : input.kind,
    ...('records' in input ? { saved_conditions: input.conditions.filter(hasConcreteReviewCondition).slice(0, 12).map(condition => clip(condition, 240)) } : {}),
    sources,
  }
  return { request, references }
}

export function reviewModelInput({ sources, ...input }: ReviewRequest) {
  return {
    ...input,
    requirement_sources: sources.filter(source => source.kind !== 'capability'),
    capability_sources: sources.filter(source => source.kind === 'capability'),
  }
}

function groundedContextValue(quote: string, value: string, material: boolean) {
  if (!material || !/^[a-z0-9][a-z0-9._+-]*$/i.test(value)) return quote.includes(value)
  let start = quote.indexOf(value)
  while (start !== -1) {
    if (!/[a-z0-9._+-]/i.test(quote[start - 1] || '') &&
      !/[a-z0-9._+-]/i.test(quote[start + value.length] || '')) return true
    start = quote.indexOf(value, start + value.length)
  }
  return false
}

const clarificationQuestions = [
  '请确认要处理的具体材料、基板规格和各工序的用途。',
  '请补充需要验证的技术指标、目标值及测量方法。',
]

export function decodeTechnicalReviewOutput(output: string): unknown {
  const json = output.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '').trim()
  try {
    return JSON.parse(json)
  } catch (error) {
    const arrayStart = /^\{\s*"requirements"\s*:\s*\[/.exec(json)?.[0].length
    if (arrayStart == null) throw error

    // Only recover complete rows from a leading requirements array. Quotes
    // and numeric strings must stay untouched for the source checks below.
    let rowEnd = arrayStart
    let depth = 1
    let quoted = false
    let escaped = false
    for (let i = arrayStart; i < json.length; i++) {
      const char = json[i]
      if (quoted) {
        if (escaped) escaped = false
        else if (char === '\\') escaped = true
        else if (char === '"') quoted = false
        continue
      }
      if (char === '"') quoted = true
      else if (char === '[' || char === '{') depth++
      else if (char === ']' || char === '}') {
        depth--
        if (depth === 0) break
        if (char === '}' && depth === 1) rowEnd = i + 1
      }
    }
    if (rowEnd === arrayStart) throw error
    const requirements = JSON.parse(`[${json.slice(arrayStart, rowEnd)}]`)
    return { requirements, questions: [], needs_clarification: true, partial_response: true }
  }
}

export function parseTechnicalReview(value: unknown, sources: ReviewRequest['sources']): TechnicalReview {
  const result = value as TechnicalReview
  const text = (value: unknown, max: number): value is string =>
    typeof value === 'string' && !!value.trim() && Array.from(value).length <= max
  if (!Array.isArray(result?.requirements) || result.requirements.length > 10 ||
    !Array.isArray(result.questions) || result.questions.length > 6) {
    throw new Error('Invalid technical review structure')
  }
  const byId = new Map(sources.map(source => [source.id, source]))
  const verify = (quote: Quote, capability: boolean) => {
    const source = byId.get(quote?.source_id)
    return !!source && (source.kind === 'capability') === capability &&
      text(quote.quote, 500) && source.excerpt.includes(quote.quote.trim())
  }

  const requirements: ReviewRequirement[] = []
  let discarded = false
  function groundedContext(raw: ReviewContext | null | undefined, quote: string): ReviewContext {
    const context: ReviewContext = {}
    for (const { key } of reviewContextFields) {
      const value = raw?.[key]
      if (value == null || value === '') continue
      if (text(value, 120) && groundedContextValue(quote, value.trim(), key === 'material' || key === 'substrate')) context[key] = value.trim()
      else discarded = true
    }
    return context
  }
  for (const row of result.requirements) {
    if (!text(row?.label, 100) || !verify(row, false)) {
      discarded = true
      continue
    }
    const requirement: ReviewRequirement = {
      label: row.label, source_id: row.source_id, quote: row.quote, context: groundedContext(row.context, row.quote), evidence: null,
    }
    requirements.push(requirement)

    const evidence = row.evidence
    if (evidence == null) {
      if (row.related_source_id && byId.get(row.related_source_id)?.kind === 'capability') {
        requirement.related_source_id = row.related_source_id
      }
      continue
    }
    if (!text(evidence.model, 140) || !text(evidence.conditions, 360) || !verify(evidence, true) ||
      !evidence.quote.includes(evidence.model.trim())) {
      if (byId.get(evidence.source_id)?.kind === 'capability') requirement.related_source_id = evidence.source_id
      discarded = true
      continue
    }
    const preserved: ReviewEvidence = {
      source_id: evidence.source_id, quote: evidence.quote, model: evidence.model, conditions: evidence.conditions,
      context: groundedContext(evidence.context, evidence.quote),
    }
    requirement.evidence = preserved
    const comparison = evidence.comparison
    if (comparison == null) continue
    if (!text(comparison.target, 70) || !text(comparison.observed, 70) ||
      !row.quote.includes(comparison.target.trim()) || !evidence.quote.includes(comparison.observed.trim())) {
      discarded = true
      continue
    }
    preserved.comparison = { target: comparison.target, observed: comparison.observed }
  }

  const questions = result.questions.filter(question => text(question, 360))
  const needsClarification = result.needs_clarification === true || discarded || !requirements.length
  return {
    requirements,
    // A question can repeat foreign specifications from a discarded row.
    questions: discarded || (needsClarification && !questions.length) ? [...clarificationQuestions] : questions,
    needs_clarification: needsClarification,
    partial_response: result.partial_response === true,
  }
}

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
