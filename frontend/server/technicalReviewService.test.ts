import { prioritize } from './reviewEvidence'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Ajv2020 from 'ajv/dist/2020.js'
import schema from '../../docs/poc/technical-review/schema.json' with { type: 'json' }
import { checkAgentSources, generateAgentReview, reading, mentions } from './technicalReviewService'
import { compare, numericalNote, supportedQuestion } from '../src/views/customer-insights/reviewComparison'

test('prioritizes native measurements, including those near the end of long passages', () => {
  const record = 'InP etching E.R.=1240 nm/min'
  const content = 'irrelevant line\n'.repeat(500) + record
  const refs = prioritize([{ id: 'a', content: 'InP optical devices' }, { id: 'b', content },
    { id: 'c', content }], { material: 'InP', process: '刻蚀', metrics: [], conditions: [] })
  assert.deepEqual(refs.map(r => r.id), ['b','a'])
  assert.ok(refs[0].content.includes(record))
  assert.ok(content.includes(refs[0].content))
  assert.equal(refs[0].content.length, 4400)
})

test('keeps up to 32 distinct technical passages', () => {
  const refs = Array.from({ length: 35 }, (_, i) => ({ id: String(i), content: 'InP etching sample ' + i }))
  assert.equal(prioritize(refs, { material: 'InP', process: '刻蚀', metrics: [], conditions: [] }).length, 32)
})

test('case variants of hyphenated materials match without counting author abbreviations', () => {
  assert.equal(mentions('P-GaN 刻蚀速率', 'p-GaN'), true)
  assert.equal(mentions('Chen et al. measured the etch rate', 'Al'), false)
})

test('incidental materials cannot support measurements', () => {
  const text = 'SiO₂ DummyとSiC Trayの区別 E.R.=1600 nm/min Sel.=27'
  assert.equal(mentions(text, 'SiC'), false)
  assert.equal(mentions(text, 'SiO2'), false)
  assert.equal(mentions('SiO₂硬掩膜，SiC沟槽', 'SiO₂'), false)
  assert.equal(mentions('SiO₂硬掩膜，SiC沟槽', 'SiC'), true)
  assert.equal(mentions('TiO2 film', 'TiO₂'), true)
  assert.equal(mentions('InPのエッチング結果', 'InP'), true)
})

test('follow-up cannot change acceptance boundaries or introduce a derived ratio', () => {
  assert.equal(supportedQuestion('核对角度>90°', '角度≥90°'), false)
  assert.equal(supportedQuestion('验证深宽比1:2', '深2 μm，宽1 μm'), false)
  assert.equal(supportedQuestion('复核选择比≥5:1', '选择比≥5:1'), true)
})

test('raw comparison keeps units, ranges and uncertainty', () => {
  assert.equal(compare(reading('≥2.0 μm/min'), reading('1762 nm/min')), 'outside')
  assert.equal(compare(reading('≥90°'), reading('70～90°')), 'overlap')
  assert.equal(compare(reading('≤2%'), reading('±4.04%')), 'undetermined')
  assert.equal(compare(reading('≥2.45'), reading('2.46')), 'within')
})

test('platform provisions flat specialists, routes per group, retries only the failing step and checks native sources', async t => {
  const libraries = ['ULVAC设备工艺能力库', '爱发科技术期刊', '专家会议'].map((name, i) => ({ name, id: String(i) }))
  const principal = { scope: 'test', headers: {}, libraries }
  const demand = 'InP刻蚀速率≥2 μm/min，TiO₂成膜温度≤150℃'
  const groups = [
    { material: 'InP', process: '刻蚀', conditions: [], metrics: [{ name: '速率', quote: '速率≥2 μm/min', raw: '≥2 μm/min' }] },
    { material: 'TiO₂', process: '成膜', conditions: [], metrics: [{ name: '温度', quote: '温度≤150℃', raw: '≤150℃' }] },
  ]
  const chunks = ['InP ICP 速率 1762 nm/min','TiO2 sputtering','速度 10 nm/min'].map((content, i) => ({
    id: 'chunk' + i, knowledge_id: 'file', knowledge_base_id: '0', is_enabled: true, content, chunk_type: 'text',
  }))
  const searched = new Set<string>()
  const agents: any[] = []
  let calls = 0
  let emptyFilm = false
  let applicability = 'partial'
  let ownership = 'match', meaning = 'match'
  let merged = false
  const sibling = { ...chunks[0], id: 'sibling', chunk_index: 101 }
  let methodQuote = 'ICP'
  let supported = true
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    const path = url.pathname.slice('/api/v1'.length)
    const body = JSON.parse(String(init.body || '{}'))
    const ok = (data: unknown) => Response.json({ data })
    if (path === '/agents') {
      if (!body.name) return ok(agents)
      assert.equal(body.config.max_completion_tokens, 16384)
      agents.push({ ...body, id: body.name })
      return ok(agents.at(-1))
    }
    if (path === '/models') return ok([{ id: 'm', type: 'KnowledgeQA', status: 'active' }])
    if (path.endsWith('/hybrid-search')) return ok([])
    if (path === '/knowledge-search') {
      assert.ok(groups.some(group => group.material === body.query), 'search must use planned queries')
      searched.add(body.knowledge_base_ids[0])
      return ok(body.knowledge_base_ids[0] === '0' ? chunks : [])
    }
    if (path === '/sessions') return ok({ id: 'session' })
    if (path === '/knowledge-chat/session') {
      const { data, instructions } = JSON.parse(body.query)
      if (data.customerEvidence) contextRoles.push(body.agent_id)
      assert.ok(!instructions.includes('measurement'))
      const system = agents.find(a => a.id === body.agent_id).config.system_prompt
      if (body.agent_id === 'ULVAC 技术复核专家') assert.match(system, /supported.*applicability/s)
      if (body.agent_id.endsWith('工艺专家')) assert.match(system, /measurement/)
      assert.equal(body.agent_enabled, false)
      assert.equal(Object.hasOwn(body, 'reasoning_effort'), false, 'respect the saved reasoning setting')
      assert.equal(body.web_search_enabled, false)
      if (emptyFilm && body.agent_id === 'ULVAC 技术复核专家') {
        assert.ok(data.candidates.every(c => c.process !== '成膜'), 'empty results must not create background candidates')
      }
      const row = { metric: 'R1', source: 'E1', quote: chunks[0].content, raw: '1762 nm/min', kind: 'measurement', object: 'InP', quantity: '刻蚀速率', reason: '历史记录' }
      const responses = {
        'ULVAC 工艺需求解析专家': { decision: 'ready', subject: 'InP', goal: '速率≥2 μm/min', groups },
        'ULVAC 技术资料检索专家': { queries: [data.group?.material] },
        'ULVAC 刻蚀工艺专家': { rows: [row, { ...row, source: 'E3', quote: chunks[2].content, raw: '10 nm/min' }] },
        'ULVAC 成膜工艺专家': { rows: emptyFilm ? [] : [{ kind: 'background', source: 'E1', quote: chunks[1].content, reason: '相关论文' }] },
        'ULVAC 技术复核专家': { decisions: [{ id: 'F1', methodQuote, ownership, meaning, supported, applicability, reason: '适用性复核' }, { id: 'F2', ownership, meaning, supported: true, applicability: 'unknown', reason: '相关论文' }], questions: emptyFilm ? [] : ['核对温度'] },
      }
      const final_content = body.agent_id === 'ULVAC 刻蚀工艺专家' && calls++ ? '{"rows":[]}' : JSON.stringify(responses[body.agent_id])
      return new Response('data: ' + JSON.stringify({ response_type: 'complete', data: { final_content } }) + '\n\n')
    }
    if (merged && path === '/chunks/file') {
      const data = url.searchParams.get('page') === '1'
        ? [{ ...sibling, knowledge_id: 'other' }, { ...sibling, is_enabled: false }]
        : [sibling]
      return Response.json({ data, total: 102 })
    }
    if (merged && path.endsWith('/chunk0')) return ok({ ...chunks[0], content: 'different' })
    if (merged && path.endsWith('/sibling')) return ok(sibling)
    if (path.startsWith('/chunks/by-id/')) return ok(chunks.find(c => path.endsWith(c.id)))
    assert.fail(path)
  })
  const contextRoles: string[] = []
  const customerEvidence = [{ sourceId: 's', kind: 'lead' as const, date: '2026-01-01', sheet: '展会', row: 1, text: '原文' }]
  const result = await generateAgentReview(principal, { demand, title: 'test', kind: 'archive', customerEvidence })
  assert.deepEqual(contextRoles, ['ULVAC 工艺需求解析专家', 'ULVAC 技术复核专家'])
  assert.deepEqual([...searched].sort(), ['0','1','2'])
  assert.equal(agents.length, 5)
  assert.equal(calls, 2)
  assert.equal(result.stages?.length, 7)
  assert.equal(result.report.metrics[0].comparisons.length, 1)
  assert.deepEqual(result.report.metrics.map(m => m.status), ['verify','no_evidence'])
  assert.match(numericalNote(reading('≤2%'), {
    ...result.report.metrics[0].comparisons[0], observed: reading('WIW ±4.04%'),
  }), /若统计口径一致，超出上限 2.04/)
  assert.equal(result.background?.length, 1)
  assert.equal(result.evidenceReasons?.VF1, '历史记录')
  assert.equal(result.report.metrics[0].comparisons[0].reason, '适用性复核')
  const validate = new Ajv2020({ strict: false }).compile(schema)
  assert.ok(validate(result.report), JSON.stringify(validate.errors))
  emptyFilm = true
  calls = 0
  const noFilmEvidence = await generateAgentReview(principal, { demand, title: 'test' })
  assert.equal(noFilmEvidence.stages?.filter(s => s.name === '成膜工艺专家').length, 1)
  assert.deepEqual(noFilmEvidence.background, [])
  assert.deepEqual(noFilmEvidence.report.questions, [])
  assert.equal(noFilmEvidence.report.metrics[1].comparisons.length, 0)
  for (const [level, expected] of [['incompatible','verify'], ['unknown','verify'], ['comparable','not_met']]) {
    calls = 0
    applicability = level
    const review = await generateAgentReview(principal, { demand, title: 'test' })
    const metric = review.report.metrics[0]
    assert.equal(metric.status, expected)
    assert.equal(metric.comparisons[0].observed?.raw, '1762 nm/min')
    assert.equal(metric.comparisons[0].comparability, level)
    assert.ok(validate(review.report), JSON.stringify(validate.errors))
  }
  calls = 0
  methodQuote = 'RIE'
  calls = 0
  const unsupportedMethod = await generateAgentReview(principal, { demand, title: 'test' })
  assert.equal(unsupportedMethod.report.metrics[0].comparisons[0].comparability, 'unknown')
  methodQuote = 'ICP'
  for ([ownership, meaning] of [['mismatch','match'], ['match','unclear']]) {
    calls = 0
    const wrong = await generateAgentReview(principal, { demand, title: 'test' })
    assert.equal(wrong.report.metrics[0].status, 'no_evidence')
  }
  ownership = meaning = 'match'
  calls = 0
  supported = false
  const rejected = await generateAgentReview(principal, { demand, title: 'test' })
  assert.equal(rejected.report.metrics[0].comparisons.length, 0)
  assert.equal(rejected.report.metrics[0].status, 'no_evidence')
  merged = supported = true
  calls = 0
  const rebound = await generateAgentReview(principal, { demand, title: 'test' })
  assert.equal(rebound.references[0].chunk_index, 101)
  assert.equal(rebound.report.metrics[0].comparisons[0].citations[0].chunk_id, 'sibling')
  sibling.content = 'missing'
  calls = 0
  const missing = await generateAgentReview(principal, { demand, title: 'test' })
  assert.equal(missing.references.length, 0)
  assert.ok(missing.notices?.some(n => n.includes('无法定位')))
  merged = false
  chunks[1].content = 'changed'
  await assert.rejects(checkAgentSources(principal, result))
})
