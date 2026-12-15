import { isOriginalEvidence, reviewAgentName, reviewPrompt, reviewContract, reviewInstructions, parseAgentReview, splitSearchHit } from './technicalReviewAgent'
import type { AgentResult } from '../src/views/customer-insights/agentReview'
import { upstream, upstreamJSON, selectLibrary, readAnswer, RequestError, type Principal } from './insightsClient'
import type { KnowledgeReferenceLike } from '../src/utils/referenceSources'
import type { ProcessKind } from '../src/views/customer-insights/processComparison'
import { sourceNames } from '../src/views/customer-insights/customerArchive'
import { depositionJournalLibrary } from './depositionEvidence'

export type ReviewRequest = { title: string; demand: string; process?: ProcessKind }

const provisioning = new Map<string, Promise<string>>()

async function ensureReviewAgent({ headers }: Principal, ids: string[]): Promise<string> {
  const { data } = await upstreamJSON('/agents?creator=mine', headers)
  const agents = data.filter(item => item.name === reviewAgentName && !item.is_builtin)
  let agent = agents[0]
  if (!agent) {
    const { data: models } = await upstreamJSON('/models', headers)
    const active = models.filter(m => m.id && m.type === 'KnowledgeQA' && m.status === 'active')
    const model = active.find(m => m.is_default) ?? active[0]
    const rerankers = models.filter(m => m.id && m.type === 'Rerank' && m.status === 'active')
    const reranker = rerankers.find(m => m.is_default) ?? rerankers[0]
    if (!reranker) throw new RequestError(409, '请先配置可用的 WeKnora 重排序模型')
    if (!model) throw new RequestError(409, '请先配置可用的 WeKnora 问答模型')
    agent = (await upstreamJSON('/agents', headers, {
      name: reviewAgentName, config: {
        agent_mode: 'smart-reasoning', agent_type: 'custom', model_id: model.id, rerank_model_id: reranker.id, system_prompt: reviewPrompt,
        max_iterations: 2, max_completion_tokens: 16384, temperature: 0.1, allowed_tools: ['search_knowledge', 'read_document'],
        knowledge_bases: ids, kb_selection_mode: 'selected', retrieve_kb_only_when_mentioned: false,
        multi_turn_enabled: false, memory_enabled: false, web_search_enabled: false,
        skills_selection_mode: 'none', mcp_selection_mode: 'none',
      },
    })).data
  }
  const cfg = agent?.config
  if (agents.length > 1 || !agent?.id || cfg?.agent_mode !== 'smart-reasoning' || !cfg.system_prompt || !cfg.rerank_model_id ||
    cfg.kb_selection_mode !== 'selected' || cfg.knowledge_bases?.length !== ids.length ||
    !ids.every(id => cfg.knowledge_bases.includes(id)) || cfg.web_search_enabled || cfg.memory_enabled ||
    cfg.web_fetch_enabled || cfg.skills_selection_mode !== 'none' || cfg.mcp_selection_mode !== 'none' ||
    !cfg.allowed_tools?.length || cfg.allowed_tools.some(tool => !['search_knowledge','read_document'].includes(tool))) {
    throw new RequestError(409, '请核对「ULVAC 技术初审专家」的唯一性、提示词、三个知识库和工具配置')
  }
  return agent.id
}

export async function checkAgentSources(principal: Principal, result: AgentResult) {
  const { report, references } = result
  const citations = [...report.cases, ...report.metrics.flatMap(m => m.comparisons)].flatMap(item => item.citations)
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

export async function generateAgentReview(principal: Principal, input: ReviewRequest): Promise<AgentResult> {
  const { scope, headers } = principal
  const ids = [sourceNames.capabilities, depositionJournalLibrary, sourceNames.meetings]
    .map(name => selectLibrary(principal.libraries, name))
  const pending = provisioning.get(scope) ?? ensureReviewAgent(principal, ids).finally(() => provisioning.delete(scope))
  provisioning.set(scope, pending)
  const agent_id = await pending
  const refs = new Map<string, KnowledgeReferenceLike>()
  function collect(items: (KnowledgeReferenceLike & { chunk_id?: string })[]) {
    if (!Array.isArray(items)) return
    for (const item of items) {
      const id = item.chunk_id || item.id
      if (!isOriginalEvidence(item) || !id || !item.knowledge_id || !ids.includes(item.knowledge_base_id || '') || (!item.content && !item.chunk_type?.startsWith('image_')) || refs.has(id)) continue
      refs.set(id, { id, knowledge_id: item.knowledge_id, knowledge_base_id: item.knowledge_base_id,
        knowledge_filename: item.knowledge_filename, knowledge_title: item.knowledge_title, chunk_type: item.chunk_type, chunk_index: item.chunk_index,
        source_locators: item.source_locators, source_chunk_id: item.source_chunk_id, content: item.content })
    }
  }
  const groups = await Promise.all(ids.map(async id => (await upstreamJSON('/knowledge-search', headers, {
    query: input.demand.slice(0, 440), knowledge_base_ids: [id], match_count: 4,
  })).data))
  groups.forEach(collect)
  const nativeHits = await reviewPassages(principal, [...refs.values()])
  refs.clear()
  collect(nativeHits)
  let correction = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const passages = Array.from(refs.values()).slice(0, 24).map(ref => ({
      chunk_id: ref.id, library: principal.libraries.find(lib => lib.id === ref.knowledge_base_id)?.name,
      title: ref.knowledge_title, content: ref.content?.slice(0, 1400),
    }))
    const query = JSON.stringify({
      demand: input.demand, process: input.process, contract: reviewContract, passages, correction, instructions: reviewInstructions,
    })
    const sessionId = (await upstreamJSON('/sessions', headers, { title: '技术初审 · ' + input.title.slice(0, 50) })).data?.id
    if (!sessionId) throw new RequestError(502, '创建初审会话失败')
    const response = await upstream('/agent-chat/' + encodeURIComponent(sessionId), headers, {
      query, agent_id, agent_enabled: true, knowledge_base_ids: ids, web_search_enabled: false, disable_title: true,
    }, 180_000)
    let messageId = ''
    let output: string
    try {
      output = await readAnswer(response, event => {
        messageId = event.assistant_message_id || messageId
        if (event.finish_reason === 'incomplete') throw new RequestError(502, '智能体回答中断，请重试')
        collect(event.knowledge_references)
        collect(event.data?.references)
        collect(event.data?.results)
      })
    } catch (error) {
      if (attempt > 0) throw error
      correction = '上次回答中断。请精简引文并返回完整 JSON。'
      continue
    }
    try {
      const result = { ...parseAgentReview(output, input.demand, [...refs.values()]), sessionId, messageId }
      await checkAgentSources(principal, result)
      return result
    } catch (error) {
      correction = '请重新生成完整 JSON。上次校验失败，' +
        (error instanceof SyntaxError ? 'JSON 语法错误' : (error as Error).message || '原文已失效')
    }
  }
  throw new RequestError(502, '初审结果未通过校验，请重试。' + correction.split('失败，').pop()?.slice(0, 120))
}
