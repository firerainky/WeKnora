import { test } from 'node:test'
import assert from 'node:assert/strict'
import example from '../../docs/poc/technical-review/example.json' with { type: 'json' }
import { generateAgentReview } from './technicalReviewService'
import { reviewAgentName } from './technicalReviewAgent'

test('three-library review runs without customer records, trend analysis or research jobs', async t => {
  const libraries = ['ULVAC设备工艺能力库', '爱发科技术期刊', '专家会议'].map((name, i) => ({ name, id: String(i) }))
  const demand = example.scopes[0].quote
  const citations = [...example.cases, ...example.metrics.flatMap(m => m.comparisons)].flatMap(m => m.citations)
  const chunks = [...new Set(citations.map(c => c.chunk_id))].map(id => ({
    id, knowledge_id: 'file', knowledge_base_id: '0', is_enabled: true,
    content: citations.filter(c => c.chunk_id === id).map(c => c.quote).join('\n'),
    chunk_type: id.endsWith('image') ? 'image_ocr' : 'text',
  }))
  const searched: string[] = []
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    const path = url.pathname.slice('/api/v1'.length)
    const body = JSON.parse(String(init.body || '{}'))
    const ok = (data: unknown) => Response.json({ data })
    if (path === '/agents') return ok([{ id: 'agent', name: reviewAgentName, config: {
      agent_mode: 'smart-reasoning', system_prompt: 'test', rerank_model_id: 'rerank', kb_selection_mode: 'selected',
      knowledge_bases: libraries.map(l => l.id), skills_selection_mode: 'none', mcp_selection_mode: 'none',
      allowed_tools: ['search_knowledge', 'read_document'],
    } }])
    if (path === '/knowledge-search') {
      assert.equal(body.query, demand)
      searched.push(body.knowledge_base_ids[0])
      return ok(body.knowledge_base_ids[0] === '0' ? chunks : [])
    }
    if (path === '/sessions') return ok({ id: 'session' })
    if (path === '/agent-chat/session') {
      const query = JSON.parse(body.query)
      assert.equal(query.demand, demand)
      assert.ok(query.contract.root.device_assessments)
      assert.equal(query.passages.length, chunks.length)
      assert.equal(query.points, undefined)
      assert.equal(body.web_search_enabled, false)
      if (calls) assert.match(query.correction, /校验失败/)
      const final_content = JSON.stringify(calls++ ? example : { opinion: '旧版', matches: [] })
      return new Response('data: ' + JSON.stringify({ response_type: 'complete', data: { final_content } }) + '\n\n')
    }
    if (path.startsWith('/chunks/by-id/')) return ok(chunks.find(c => path.endsWith(c.id)))
    assert.fail(path)
  })
  const result = await generateAgentReview({ scope: 'test', headers: {}, libraries }, { demand, title: 'InP' })
  assert.deepEqual(searched.sort(), ['0','1','2'])
  assert.equal(calls, 2)
  assert.deepEqual(result.report, example)
})
