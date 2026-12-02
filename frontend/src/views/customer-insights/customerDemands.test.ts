import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demandInput, demandPrompt, demandSourceVersion, parseDemands, readDemandSnapshot, visibleDemandConditions } from './customerDemands'
import type { SemiconLead } from './semiconLeads'
import type { SalesReport } from './salesReports'
import { buildCustomerProfile } from './customerProfile'

const lead: SemiconLead = {
  id: '合并:2', sheet: '合并', row: 2, company: '试验客户',
  date: '2026-03-25', products: ['真空成膜'], field: '', notes: 'ガラス基板への膜厚 100 nm の成膜を希望。',
  action: '安排后续沟通',
}
const report: SalesReport = {
  id: 'report-2', documentId: 'report-doc', sheet: '营业组', row: 2, company: lead.company,
  endCustomer: '最终客户', activityDate: '2026-08-06', reportDate: '2026-08-07',
  activity: '技术交流', model: 'NE-550EX', application: '', purpose: '', issues: '',
  details: '客户继续评估玻璃镀膜方案。', conclusion: '已开展交流，未验证工艺。', nextAction: '计划准备样品',
}
const response = (condition: string, sourceId = lead.id) => JSON.stringify({
  demands: [{
    title: '玻璃基板镀膜', conditions: [condition], question: '目标均匀性是多少？', source_ids: [sourceId],
  }],
})

test('sparse demand headings suppress repeated conditions but retain independent facts', () => {
  const draft = { title: '扩增 InP 刻蚀设备', question: '', conditions: ['材料是 InP，工艺是刻蚀'], source_ids: [lead.id] }
  assert.deepEqual(visibleDemandConditions(draft), [])
  assert.deepEqual(visibleDemandConditions({
    ...draft, conditions: ['材料：InP', '工艺：刻蚀', '晶圆尺寸 4 英寸', '目标深度 ≤ 2 μm'],
  }), ['晶圆尺寸 4 英寸', '目标深度 ≤ 2 μm'])
  assert.deepEqual(visibleDemandConditions({
    ...draft, title: '评估 NE-550-EX', conditions: ['型号：NE-550'],
  }), ['型号：NE-550'])
})

test('stored demands can be reopened, marked stale and replaced after the input changes', () => {
  const values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null }
  const key = 'tenant:user:customer'
  const sources = new Set([lead.id])
  const oldVersion = demandSourceVersion('workbook', demandInput([lead]))
  const newVersion = demandSourceVersion('workbook', demandInput([{ ...lead, notes: '膜厚を 150 nm に変更。' }]))
  assert.notEqual(oldVersion, newVersion)
  const save = (output: string, sourceVersion: string) => {
    const demands = parseDemands(output, sources)
    values.set(key, JSON.stringify({ demands, sourceVersion, updatedAt: '2026-11-30T00:00:00Z' }))
  }

  save(response('厚度 100 nm'), oldVersion)
  assert.equal(readDemandSnapshot(storage, key)?.sourceVersion, oldVersion)
  assert.equal(readDemandSnapshot(storage, 'other-tenant:user:customer'), undefined)
  assert.throws(() => save(response('厚度 150 nm', '合并:99'), newVersion), /未知来源/)
  assert.deepEqual(readDemandSnapshot(storage, key)?.demands[0].conditions, ['厚度 100 nm'])
  save(response('厚度 150 nm'), newVersion)
  assert.equal(readDemandSnapshot(storage, key)?.sourceVersion, newVersion)
  assert.deepEqual(readDemandSnapshot(storage, key)?.demands[0].conditions, ['厚度 150 nm'])
})

test('no demand is a valid result and planned actions without notes are excluded', () => {
  assert.deepEqual(parseDemands('{"demands":[]}'), [])
  assert.deepEqual(demandInput([{ ...lead, notes: '' }]), [])
})

test('a response truncated inside a source ID reports invalid JSON', () => {
  const truncated = response('厚度 100 nm').slice(0, -6)
  assert.throws(() => parseDemands(truncated, new Set([lead.id])), /未返回完整有效的 JSON/)
})

test('Japanese source text is sent intact with an explicit Simplified Chinese output instruction', () => {
  assert.equal(demandInput([lead])[0].notes, lead.notes)
  assert.match(demandPrompt, /日文.*需求标题、明确条件、待确认问题一律用简体中文/)
  assert.match(demandPrompt, /来源 id 原样返回/)
})

test('report-only and mixed dossiers feed the same demand extraction', () => {
  assert.deepEqual(demandInput([], [report]).map(item => [item.kind, item.id, item.date]), [
    ['report', report.id, report.activityDate],
  ])
  const input = demandInput([lead], [report])
  assert.deepEqual(input.map(item => item.kind), ['report', 'lead'])
  assert.notEqual(demandSourceVersion('workbook', input), demandSourceVersion('workbook', demandInput([lead], [{
    ...report, conclusion: '已验证。'
  }])))
  const drafts = (ids: string[]) => JSON.stringify({ demands: [{
    title: '玻璃基板镀膜', conditions: [], question: '', progress: '已开展交流', source_ids: ids,
  }] })
  const allowed = new Set(input.map(item => item.id))
  const reports = new Set([report.id])
  assert.equal(parseDemands(drafts([lead.id]), allowed, reports)[0].progress, undefined)
  assert.equal(parseDemands(drafts([lead.id, report.id]), allowed, reports)[0].progress, '已开展交流')
})

test('customer profile orders both sources by activity date and keeps plans separate', () => {
  const profile = buildCustomerProfile({ key: lead.company, name: lead.company, leads: [lead], reports: [report] })
  assert.deepEqual(profile.activities.map(item => [item.kind, item.date, item.outcome, item.nextAction]), [
    ['report', '2026-08-06', report.conclusion, report.nextAction],
    ['lead', '2026-03-25', '', lead.action],
  ])
  assert.deepEqual(profile.products, [report.model, ...lead.products])
  assert.deepEqual(profile.endCustomers, [report.endCustomer])
})
