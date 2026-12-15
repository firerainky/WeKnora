import { previousChars, prioritize } from './reviewEvidence'
import { isOriginalEvidence, splitSearchHit } from './technicalReviewAgent'
import { customerContext, parseIntake, specialists, type Group, type ReviewRequest } from './reviewSpecialists'
import { compare, reviewConclusion, supportedQuestion } from '../src/views/customer-insights/reviewComparison'
import type { AgentReview, AgentResult, ReviewValue, Citation } from '../src/views/customer-insights/agentReview'
import { upstreamJSON, selectLibrary, RequestError, type Principal } from './insightsClient'
import type { KnowledgeReferenceLike } from '../src/utils/referenceSources'
import { sourceNames } from '../src/views/customer-insights/customerArchive'
import { depositionJournalLibrary } from './depositionEvidence'

export async function checkAgentSources(principal: Principal, result: AgentResult) {
  const { report, references } = result
  const citations = [...report.cases, ...report.metrics.flatMap(m => m.comparisons)].flatMap(item => item.citations)
  citations.push(...(result.background ?? []).map(b => b.citation))
  await Promise.all(references.map(async ref => {
    if (!ref.id || !principal.libraries.some(lib => lib.id === ref.knowledge_base_id)) throw new Error()
    const { data } = await upstreamJSON('/chunks/by-id/' + encodeURIComponent(ref.id), principal.headers)
    if (!data?.is_enabled || data.id !== ref.id || data.knowledge_id !== ref.knowledge_id ||
      data.knowledge_base_id !== ref.knowledge_base_id ||
      citations.some(c => c.chunk_id === ref.id && c.quote && !data.content?.includes(c.quote))) throw new Error()
  }))
}

// Search can return several adjacent chunks under the best hit's ID. Only expose
// individual native chunks already present in that hit, never the whole file.
async function reviewPassages(principal: Principal, hits: KnowledgeReferenceLike[]) {
  const pages = new Map<string, Promise<KnowledgeReferenceLike[]>>()
  const groups = await Promise.all(hits.map(async hit => {
    if (hit.chunk_type !== 'text' || !hit.knowledge_id || !hit.content || hit.content.length < 500) return [hit]
    const page = Math.floor(Math.max(0, hit.chunk_index || 0) / 20) + 1
    const path = '/chunks/' + encodeURIComponent(hit.knowledge_id) + '?page=' + page + '&page_size=20'
    if (!pages.has(path)) pages.set(path, upstreamJSON(path, principal.headers).then(({ data }) =>
      Array.isArray(data) ? data.filter(chunk => chunk.is_enabled) : []))
    const chunks = await pages.get(path)!
    return splitSearchHit(hit, chunks)
  }))
  return [...groups.flatMap(items => items.slice(0, 1)), ...groups.flatMap(items => items.slice(1))]
}

type Run = Awaited<ReturnType<typeof specialists>>
type Finding = { previous?: string; object?: string; quantity?: string; reviewReason?: string; id: string; metric: string; kind: 'measurement'|'background'|'lead'; applicability?: Metric['comparisons'][number]['comparability']; raw: string; reason: string
  citation: Citation; model: string | null; ref: KnowledgeReferenceLike; group: Group }
type Metric = AgentReview['metrics'][number]

export function reading(raw: string): ReviewValue {
  const text = raw.normalize('NFKC').replace(/\s/g, '').replace('>=','≥').replace('<=','≤')
  const match = text.match(/^([≥≤><=]?)(\d+(?:\.\d+)?)?°?([±~〜至–-]\d+(?:\.\d+)?)?([a-zA-ZμÅ°%/]+)?$/)
  if (!match || (!match[2] && !match[3]) || (match[1] && match[3])) return { kind: 'unparsed', raw }
  const [, sign, first, second] = match
  const unit = match[4] || (text.endsWith('°') ? '°' : '1')
  if (unit.length > 8) return { kind: 'unparsed', raw }
  if (second?.startsWith('±')) return { kind: 'plus_minus', raw, unit, center: first ? +first : null, delta: +second.slice(1) }
  if (second && first) return { kind: 'range', raw, low: +first, high: +second.slice(1), unit, low_inclusive: true, high_inclusive: true }
  if (!first) return { kind: 'unparsed', raw }
  const op = ({ '≥':'gte','≤':'lte','>':'gt','<':'lt' } as const)[sign] ?? 'eq'
  return { kind: 'number', raw, unit, value: +first, op }
}

export function mentions(text: string, material: string) {
  const token = material.normalize('NFKC').trim()
  if (!token) return false
  // Exclude incidental mentions before ranking, even if both models would agree.
  const normalized = text.normalize('NFKC').replace(/\bet\s+al\./gi, ' ').replace(/(\b[A-Za-z][a-zA-Z0-9]*|[\u4e00-\u9fff]+)\s*(?:作为|用作|制成的)?\s*(?:tray\b|dummy\b|carrier\b|(?:hard\s*)?mask\b|载盘|托盘|陪片|假片|硬?掩膜|硬?掩模)/gi, ' ')
  if (!/^[A-Za-z0-9]+$/.test(token)) return normalized.toLowerCase().includes(token.toLowerCase())
  return new RegExp('(?<![a-zA-Z0-9])' + token + '(?![a-zA-Z0-9])', 'i').test(normalized)
}

async function retrieve(principal: Principal, run: Run, ids: string[], group: Group, notices: Set<string>) {
  const queries = await run('search', { group }, value => {
    if (!Array.isArray(value.queries) || !value.queries.length || value.queries.some(q => typeof q !== 'string' || !q.trim())) throw Error('缺少检索词')
    return value.queries.slice(0, 3) as string[]
  })
  const batches = await Promise.all([...new Set(queries)].flatMap(query => ids.map(async id => {
    try {
      const { data } = await upstreamJSON('/knowledge-search', principal.headers, {
        query: query.slice(0, 440), knowledge_base_ids: [id], match_count: 6,
      })
      return (data ?? []) as KnowledgeReferenceLike[]
    } catch (e) {
      if (e instanceof RequestError && e.status < 500) throw e
      notices.add('部分检索请求失败，缺少对照的指标需补查。')
      return null
    }
  })))
  if (batches.every(b => !b)) throw new RequestError(502, '技术资料检索失败')
  const distinct = (items: KnowledgeReferenceLike[]) => [...new Map(items.filter(r => r.id && r.content &&
    r.knowledge_id && ids.includes(r.knowledge_base_id || '') && isOriginalEvidence(r)).map(r => [r.id, r])).values()]
  const hits = distinct(batches.flatMap(b => b ?? []).map(r => ({ ...r, id: (r as { chunk_id?: string }).chunk_id || r.id })))
  const score = (r: KnowledgeReferenceLike) => Number(mentions(r.content!, group.material))
  const supplement = group.material ? ids : []
  const extra = await Promise.all(supplement.map(async id => {
    try {
      const { data } = await upstreamJSON('/knowledge-bases/' + encodeURIComponent(id) + '/hybrid-search', principal.headers, {
        query_text: group.material.normalize('NFKC'), match_count: 30, skip_context_enrichment: true,
      })
      return (data ?? []).filter((r: KnowledgeReferenceLike) => r.content && score(r))
    } catch (e) {
      if (e instanceof RequestError && e.status < 500) throw e
      notices.add('部分材料关键词补检失败。')
      return []
    }
  }))
  const native = distinct(await reviewPassages(principal, distinct([...hits, ...extra.flat()])))
  // Limit the specialist's context to sources actually naming the workpiece.
  return prioritize(native.filter(r => !group.material || score(r)), group)
}

// Restore whitespace from the native chunk without accepting rewritten numbers or punctuation.
function original(text: string, quote: string) {
  if (!quote || typeof quote !== 'string' || !quote.trim()) return ''
  if (text.includes(quote)) return quote
  const compact = quote.replace(/\s/g, '')
  const start = text.replace(/\s/g, '').indexOf(compact)
  if (start < 0) return ''
  const chars = [...text.matchAll(/\S/g)]
  return text.slice(chars[start].index, chars[start + compact.length - 1].index! + 1)
}

function previousPassage(ref: KnowledgeReferenceLike, refs: KnowledgeReferenceLike[]) {
  if (!ref.chunk_index || ref.chunk_type !== 'text') return
  return refs.find(r => r.knowledge_id === ref.knowledge_id && r.knowledge_base_id === ref.knowledge_base_id &&
    r.chunk_type === 'text' && r.chunk_index === ref.chunk_index! - 1)?.content?.slice(-previousChars)
}

async function assess(group: Group, refs: KnowledgeReferenceLike[], run: Run, notices: Set<string>) {
  const passages = refs.map((ref, i) => ({ source: 'E' + (i+1), title: ref.knowledge_title, previous: previousPassage(ref, refs), content: ref.content! }))
  // Preserve individually validated rows if another row needs a correction.
  const findings: Finding[] = []
  return run(group.process, { group, passages }, (value, last) => {
    if (!Array.isArray(value.rows)) throw Error('缺少rows')
    let invalid = false
    for (const row of value.rows) {
      if (!row) continue
      const index = passages.findIndex(p => p.source === row?.source)
      const ref = refs[index]
      const quote = ref && original(ref.content!, row.quote)
      const measured = row.kind === 'measurement'
      const raw = measured && quote ? original(quote, row.raw) : ''
      if (!quote || !['measurement','background','lead'].includes(row.kind) || typeof row.reason !== 'string' ||
          (measured && (!raw || ![row.object, row.quantity].every(v => typeof v === 'string' && v.trim()) || !group.metrics.some(m => m.id === row.metric)))) {
        invalid = true
        continue
      }
      if (measured && (!mentions(ref.content!, group.material) || !/\d/.test(raw))) {
        notices.add('已排除缺少目标材料或数值的实测候选。')
        continue
      }
      if (findings.some(f => f.ref.id === ref.id && (measured
        ? f.metric === row.metric && f.raw === raw : !f.raw))) continue
      const model = typeof row.model === 'string' && row.model && ref.content!.includes(row.model) ? row.model : null
      const citation: Citation = { chunk_id: ref.id!, quote, kind: ref.chunk_type?.startsWith('image_') ? 'image' : 'text' }
      findings.push({ id: '', metric: row.metric, kind: row.kind, object: row.object, quantity: row.quantity, reason: row.reason, raw, model, citation, ref, group })
    }
    if (invalid && !last) throw Error('请逐字摘录短句，禁止省略、拼接，核对source和metric编号，实测须填object和quantity，raw须包含于quote。')
    if (invalid) notices.add('有候选资料未通过原文校验，已排除。')
    return findings
  })
}

// Search excerpts may span chunks. Resolve only an already quoted passage,
// never expand the evidence to another document or trust the search offset.
async function locate(principal: Principal, rows: Finding[], refs: KnowledgeReferenceLike[], notices: Set<string>) {
  type Chunk = KnowledgeReferenceLike & { is_enabled: boolean }
  const cache = new Map<string, ReturnType<typeof upstreamJSON>>()
  function read(path: string) {
    if (!cache.has(path)) cache.set(path, upstreamJSON(path, principal.headers))
    return cache.get(path)!
  }
  const located: Finding[] = []
  for (const row of rows) {
    const { ref, citation } = row
    if (!principal.libraries.some(lib => lib.id === ref.knowledge_base_id)) throw new Error()
    const { data }: { data: Chunk } = await read('/chunks/by-id/' + encodeURIComponent(ref.id!))
    if (!data?.is_enabled || data.id !== ref.id || data.knowledge_id !== ref.knowledge_id ||
        data.knowledge_base_id !== ref.knowledge_base_id) throw new Error()
    const matches = (c: Chunk) => c.id && c.is_enabled && c.knowledge_id === ref.knowledge_id &&
      c.knowledge_base_id === ref.knowledge_base_id && isOriginalEvidence(c) && c.content?.includes(citation.quote!)
    let chunk: Chunk | undefined = matches(data) ? data : undefined
    for (let page = 1; !chunk; page++) {
      const result = await read('/chunks/' + encodeURIComponent(ref.knowledge_id!) + '?page=' + page + '&page_size=100')
      if (!Array.isArray(result.data)) throw new Error()
      chunk = result.data.find(matches)
      if (!result.data.length || page * 100 >= (result.total ?? 0)) break
    }
    if (!chunk) {
      notices.add('部分引文无法定位到单个原文片段，已排除。')
      continue
    }
    if (located.some(f => f.ref.id === chunk.id && f.metric === row.metric && f.kind === row.kind && f.raw === row.raw)) continue
    located.push({ ...row, previous: previousPassage(chunk, refs), model: row.model && chunk.content!.includes(row.model) ? row.model : null,
      ref: { ...chunk, knowledge_title: ref.knowledge_title, knowledge_filename: ref.knowledge_filename },
      citation: { ...citation, chunk_id: chunk.id!, kind: chunk.chunk_type?.startsWith('image_') ? 'image' : 'text' } })
  }
  return located
}

function status(comparisons: Metric['comparisons']): Metric['status'] {
  const direct = comparisons.filter(c => c.comparability === 'comparable').map(c => c.numeric_relation)
  if (direct.includes('within') && direct.includes('outside')) return 'conflicting'
  if (direct.includes('outside')) return 'not_met'
  if (direct.includes('within') && direct.every(r => r === 'within')) return 'met'
  return comparisons.length ? 'verify' : 'no_evidence'
}

function assemble(demand: string, groups: Group[], findings: Finding[], questions: string[]) {
  const report: AgentReview = {
    schema_version: '0.2', title: groups.map(g => g.material + ' ' + g.process + ' · ' + g.metrics.slice(0,3).map(m => m.name).join('、')).join(' / ').replace(/[\r\n]/g, '').slice(0,60),
    scopes: [], cases: [], metrics: [], questions: questions.map(text => ({ text, metric_ids: [] })), device_assessments: [], summary: '',
  }
  const background: AgentResult['background'] = []
  const evidenceReasons: Record<string, string> = {}
  const evidenceChecks: NonNullable<AgentResult['evidenceChecks']> = {}
  const basis = { object: null, method: null, numerator: null, denominator: null, conditions: [] }
  for (const group of groups) {
    const { process, material, conditions } = group
    const scope_id = 'S' + (report.scopes.length + 1)
    report.scopes.push({ id: scope_id, process, material: material || null, conditions, quote: demand })
    for (const { id, name, quote, raw } of group.metrics) {
      const target = raw ? reading(raw) : null
      const comparisons: Metric['comparisons'] = []
      for (const f of findings.filter(f => f.metric === id && f.kind === 'measurement')) {
        const observed = reading(f.raw)
        evidenceReasons['V' + f.id] = f.reason
        evidenceChecks['V' + f.id] = { object: f.object!, quantity: f.quantity! }
        const citations = [f.citation]
        report.cases.push({ id: f.id, model: f.model, process, material: material || null, conditions: [], citations })
        comparisons.push({ id: 'V' + f.id, case_id: f.id, observed, basis, citations, evidence_type: 'measurement',
          comparability: f.applicability ?? 'unknown', numeric_relation: f.applicability === 'incompatible' ? 'undetermined' : compare(target, observed), reason: f.reviewReason || f.reason })
      }
      report.metrics.push({ id, scope_id, name, key: name, original_term: quote, quote, target, basis: { ...basis, conditions },
        comparisons, status: status(comparisons), reason: comparisons.length ? '按原始记录逐项核对，分项结果不能证明同时满足。' : '未找到同对象、同指标的可核对实测记录。' })
    }
    const metrics = report.metrics.filter(m => m.scope_id === scope_id)
    const samples = report.cases.filter(c => c.model && metrics.some(m => m.comparisons.some(v => v.case_id === c.id)))
    for (const model of new Set(samples.map(s => s.model!))) {
      const case_ids = samples.filter(s => s.model === model).map(s => s.id)
      const metric_results = metrics.map(m => {
        const readings = m.comparisons.filter(c => case_ids.includes(c.case_id))
        return { metric_id: m.id, comparison_ids: readings.map(c => c.id), status: status(readings) }
      })
      report.device_assessments.push({ scope_id, model, case_ids, metric_results, joint_case_ids: [],
        assessment: metric_results.some(m => m.status === 'not_met') ? 'gap' : 'needs_validation', summary: '需按同组样片验证全部指标。' })
    }
  }
  for (const { kind, reviewReason, reason, citation } of findings) {
    if (kind !== 'measurement') background.push({ grade: kind === 'lead' ? 'D' : 'C', reason: reviewReason || reason, citation })
  }
  report.summary = reviewConclusion(report.metrics) || '分项实测满足，需核对同一组样片能否同时满足。'
  return { report, background, evidenceReasons, evidenceChecks }
}

export async function generateAgentReview(principal: Principal, input: ReviewRequest): Promise<AgentResult> {
  const ids = [sourceNames.capabilities, depositionJournalLibrary, sourceNames.meetings].map(name => selectLibrary(principal.libraries, name))
  const { groups, stages } = input.intake ?? await parseIntake(principal, input)
  const run = await specialists(principal, stages)
  const notices = new Set<string>()
  const findings: Finding[] = []
  for (const group of groups) {
    const refs = await retrieve(principal, run, ids, group, notices)
    const rows = await assess(group, refs, run, notices)
    findings.push(...await locate(principal, rows, refs, notices))
  }
  findings.forEach((f,i) => { f.id = 'F' + (i+1) })
  const candidates = findings.map(({ ref, group, ...f }) => ({ ...f, material: group.material, process: group.process, context: ref.content }))
  const { accepted, questions } = await run('audit', { demand: input.demand, groups, candidates, ...customerContext(input) }, (value, last) => {
    if (!Array.isArray(value.decisions) || !Array.isArray(value.questions)) throw Error('缺少复核结果')
    const accepted: Finding[] = []
    for (const f of findings) {
      const decision = value.decisions.find(d => d?.id === f.id)
      if (![decision?.ownership, decision?.meaning].every(v => ['match','mismatch','unclear'].includes(v)) ||
          typeof decision?.supported !== 'boolean' || typeof decision.reason !== 'string' || !decision.reason.trim() ||
          !['comparable','partial','unknown','incompatible'].includes(decision.applicability)) {
        if (!last) throw Error('逐项提供F编号、布尔值supported、ownership与meaning（match/mismatch/unclear）、applicability和reason，不能用等级代替。')
        notices.add('部分候选未获完整复核，已排除。')
        continue
      }
      if (!decision.supported || decision.ownership !== 'match' || decision.meaning !== 'match') continue
      if (f.kind === 'measurement' && decision.applicability === 'comparable' &&
          !original(f.ref.content!, decision.methodQuote)) {
        if (!last) throw Error('同条件可比须逐字提供context里的工艺方法原文methodQuote，条件缺失请重新核对适用性。')
        notices.add('部分同条件判断缺少工艺方法原文，已保留实测并标为待确认。')
        accepted.push({ ...f, applicability: 'unknown', reviewReason: '未能从原文核实工艺方法。' })
        continue
      }
      accepted.push({ ...f, applicability: decision.applicability, reviewReason: decision.reason })
    }
    const questions = value.questions.filter(q => typeof q === 'string' && q.trim() && supportedQuestion(q, input.demand)).slice(0,3)
    return { accepted, questions: questions as string[] }
  })
  const references = [...new Map(accepted.map(({ ref }) => [ref.id, { id: ref.id, knowledge_id: ref.knowledge_id,
    knowledge_base_id: ref.knowledge_base_id, knowledge_filename: ref.knowledge_filename, knowledge_title: ref.knowledge_title,
    chunk_type: ref.chunk_type, chunk_index: ref.chunk_index, source_locators: ref.source_locators, source_chunk_id: ref.source_chunk_id }])).values()]
  const { sessionId, messageId } = stages.at(-1)!
  const result = { ...assemble(input.demand, groups, accepted, questions), references, sessionId, messageId, stages, notices: [...notices] }
  await checkAgentSources(principal, result)
  return result
}
