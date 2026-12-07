import type { KnowledgeReferenceLike } from '@/utils/referenceSources'
import type { ArchivedCompany } from './customerArchive'
import { buildCustomerProfile, type CustomerActivity } from './customerProfile'
import type { SalesReport } from './salesReports'
import type { SemiconLead } from './semiconLeads'

export type SolutionReference =
  | { kind: 'lead'; row: SemiconLead }
  | { kind: 'report'; row: SalesReport }
  | { kind: 'capability'; item: KnowledgeReferenceLike }

type Quote = { source_id: number; quote: string }
type Comparison = Quote & { requirement: number; assessment: string }

export type CustomerSolution = {
  requirements: (Quote & { label: string })[] | null
  candidates: (Quote & { model: string; comparisons: Comparison[] | null })[] | null
  steps: string[] | null
  questions: string[] | null
  next_action: string
}

const clip = (text: string, limit: number) => Array.from(text.trim()).slice(0, limit).join('')
const unique = (items: string[]) => [...new Set(items.filter(Boolean))]

function excerpts(activity: CustomerActivity) {
  if (activity.kind === 'lead') {
    const { notes, field, products } = activity.source
    return [clip(notes, 2500), clip(field, 150), clip(products.join('、'), 250)]
  }
  const { issues, purpose, details, conclusion, application, model } = activity.source
  return [clip(issues, 400), clip(purpose, 350), clip(details, 1250), clip(conclusion, 650), clip(application, 200), clip(model, 120)]
}

type SolutionTopic = { key: string; title: string; records: CustomerActivity[] }

export function solutionTopics(company: ArchivedCompany): SolutionTopic[] {
  const records = buildCustomerProfile(company).activities.filter(activity => {
    const narrative = activity.kind === 'lead' ? [activity.source.notes] :
      [activity.source.issues, activity.source.purpose, activity.source.details, activity.source.conclusion]
    return narrative.some(value => value.trim() && !/^(?:无|なし|無し|N\/?A|[-―]+)$/i.test(value.normalize('NFKC').trim()))
  })
  const byId = new Map(records.map(activity => [activity.id, activity]))
  const topics = company.demands.flatMap((demand, index) => {
    const sources = unique(demand.source_ids).flatMap(id => {
      const activity = byId.get(id)
      return activity ? [activity] : []
    })
    return sources.length ? [{ key: `demand:${index}`, title: demand.title, records: sources }] : []
  })
  if (topics.length) return topics
  return records.map(activity => {
    const label = activity.kind === 'lead' ? '展会线索' : '营业报告'
    const summary = clip(excerpts(activity).find(Boolean) || '', 80)
    return {
      key: activity.id,
      title: [activity.date, `${label} · 第 ${activity.source.row} 行`, summary].filter(Boolean).join(' · '),
      records: [activity],
    }
  })
}

export function solutionSearchQuery(topic: SolutionTopic) {
  return clip(unique([topic.title, ...topic.records.flatMap(activity => [
    ...activity.products, ...excerpts(activity).slice(0, 3).map(field => clip(field, 100)),
  ])]).join(' '), 440)
}

export function prepareSolution(company: string, topic: SolutionTopic, capabilities: KnowledgeReferenceLike[]) {
  const references: SolutionReference[] = []
  const sources: { id: number; kind: SolutionReference['kind']; title: string; excerpt: string }[] = topic.records.slice(0, 8).map(activity => {
    const { source, kind } = activity
    const id = activity.kind === 'lead'
      ? references.push({ kind: 'lead', row: activity.source })
      : references.push({ kind: 'report', row: activity.source })
    return { id, kind, title: clip(`${source.sheet} · 第 ${source.row} 行`, 240), excerpt: excerpts(activity).filter(Boolean).join('\n') }
  })
  for (const item of capabilities.filter(item => item.knowledge_id && item.content?.trim()).slice(0, 4)) {
    const id = references.push({ kind: 'capability', item })
    sources.push({
      id, kind: 'capability',
      title: clip(item.knowledge_filename || item.knowledge_title || '设备工艺资料', 240),
      excerpt: clip(item.content || '', 3000),
    })
  }
  return { request: { subject: clip(`${company} · ${topic.title}`, 300), sources }, references }
}

export type SolutionRequest = ReturnType<typeof prepareSolution>['request']

export function parseSolutionDraft(output: string, sources: SolutionRequest['sources']): CustomerSolution {
  const draft = JSON.parse(output.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi, '')) as CustomerSolution
  const text = (value: unknown, max: number) =>
    typeof value === 'string' && !!value.trim() && Array.from(value).length <= max
  const requirements = draft?.requirements
  const candidates = draft?.candidates
  const list = (items: unknown, max: number) =>
    Array.isArray(items) && items.length <= max && items.every(value => text(value, 360))
  if (!Array.isArray(requirements) || requirements.length > 10 || !Array.isArray(candidates) || candidates.length > 3 ||
    !list(draft.steps, 4) || !list(draft.questions, 6) || !text(draft.next_action, 360) ||
    (!requirements.length && (candidates.length || !draft.questions?.length))) {
    throw new Error('Invalid solution structure')
  }
  const byId = new Map(sources.map(source => [source.id, source]))
  const verify = (ref: Quote, capability: boolean) => {
    const source = byId.get(ref?.source_id)
    return !!source && (source.kind === 'capability') === capability &&
      text(ref.quote, 500) && source.excerpt.includes(ref.quote.trim())
  }
  if (!requirements.every(item => text(item?.label, 100) && verify(item, false))) {
    throw new Error('Invalid requirement citation')
  }
  const models = new Set<string>()
  for (const candidate of candidates) {
    if (!text(candidate?.model, 140) || !verify(candidate, true) || !candidate.quote.includes(candidate.model.trim()) ||
      !Array.isArray(candidate.comparisons) || models.has(candidate.model.trim().toLowerCase())) {
      throw new Error('Invalid candidate citation')
    }
    const compared = new Set<number>()
    for (const row of candidate.comparisons) {
      if (!Number.isInteger(row?.requirement) || row.requirement < 1 || row.requirement > requirements.length ||
        compared.has(row.requirement) || !text(row.assessment, 360) || !verify(row, true) ||
        (row.source_id !== candidate.source_id && !row.quote.includes(candidate.model.trim()))) {
        throw new Error('Invalid comparison citation')
      }
      compared.add(row.requirement)
    }
    models.add(candidate.model.trim().toLowerCase())
  }
  return draft
}
