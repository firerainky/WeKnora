import assert from 'node:assert/strict'
import test from 'node:test'
import { parseOverviewOptions, prepareCustomerOverview, readOverviewOptions, summarizeCustomerOverview } from './customerOverviewModel'
import type { InsightCompany, SalesReport } from '../src/views/customer-insights/salesReports'

const report: SalesReport = {
  id: 'original-row', documentId: 'report', sheet: '报告', row: 2, company: '示例有限公司',
  endCustomer: '', activityDate: '2026-04-22', reportDate: '2026-04-23', activity: '技术交流',
  model: '', application: 'Mask Bank', purpose: '', issues: '', details: '基板经过石英研磨、洗浄和成膜，用于 Mask Blank 制造。另有独立的 DRAM 存储芯片制造业务。客户正在评估 SIH-1600B 溅射设备，另询问 Dry Pump。',
  conclusion: '已开展技术交流。', nextAction: '拟准备报价。',
}
const company: InsightCompany = { key: '示例有限公司', name: report.company, reports: [report], leads: [] }
const evidence = { source_id: 'S1', source_field: 'details' }
const labels = {
  products: [],
  customer_industry_type: [{ ...evidence, value: '半导体' }],
  follow_up_status: [{ source_id: 'S1', source_field: 'conclusion', value: '技交' }],
}

test('the current file supplies field labels, selectable values and validated source references', async () => {
  const options = await readOverviewOptions()
  assert.deepEqual(options.find(field => field.id === 'follow_up_status')?.options.map(option => [option.code, option.value]),
    [['inquiry', '引合'], ['discussion', '技交'], ['follow-up', '跟注'], ['closed-won', '受注'], ['closed-lose', '失注']])
  const job = prepareCustomerOverview(company, options)
  assert.match(job.prompt, /客户行业划分/)
  assert.match(job.prompt, /主营业务/)
  assert.deepEqual(job.validate(labels).fields.map(field => [field.id, field.values[0]?.value]), [
    ['customer_industry_type', '半导体'], ['follow_up_status', '技交'],
  ])
  assert.throws(() => job.validate({ ...labels, customer_industry_type: [{ ...evidence, value: 'semiconductor' }] }), /无效候选值/)
  assert.throws(() => job.validate({ ...labels, follow_up_status: [{ ...evidence, value: '初步接触' }] }), /无效候选值/)
  assert.deepEqual(job.validate({ products: [], customer_industry_type: [], follow_up_status: [] }).fields.map(field => field.values), [[], []])
  assert.throws(() => job.validate({ ...labels, customer_industry_type: [{ ...evidence, value: '半导体', source_field: 'purpose' }] }), /无法核对/)
})

test('new fields and edited candidates use the same prompt, validation and response shape', () => {
  const field = { id: 'region', label: '地区', maxSelections: 1, guidance: '按已有资料判断', options: [{ value: '华中', hint: '河南等' }] }
  const config = parseOverviewOptions(JSON.stringify({ fields: [field] }))
  const job = prepareCustomerOverview(company, config)
  assert.match(job.prompt, /华中/)
  assert.deepEqual(job.validate({ products: [], region: [] }).fields, [{ id: 'region', label: '地区', values: [] }])
  assert.throws(() => job.validate({ products: [], region: [{ ...evidence, value: '旧选项' }] }), /无效候选值/)
  assert.throws(() => parseOverviewOptions(JSON.stringify({ fields: [field, field] })), /id 重复/)
})

test('extracts products from the source text, deduplicates models and rejects unsupported model names', async () => {
  const job = prepareCustomerOverview(company, await readOverviewOptions())
  const model = { ...evidence, model: 'SIH-1600B', category: '溅射设备', relationship: '评估' }
  const category = { ...evidence, model: '', category: 'Dry Pump', relationship: '询问' }
  const result = job.validate({ ...labels, products: [model, model, category] })
  assert.deepEqual(result.products.map(({ quote, ...item }) => item), [
    { model: 'SIH-1600B', category: '溅射设备', relationship: '评估', sourceId: report.id },
    { model: '', category: 'Dry Pump', relationship: '询问', sourceId: report.id },
  ])
  assert.match(result.products[0].quote, /客户正在评估 SIH-1600B/)
  assert.throws(() => job.validate({ ...labels, products: [{ ...model, model: 'SIH-1600' }] }), /与原文不符/)
  assert.throws(() => job.validate({ ...labels, products: [{ ...model, relationship_field: 'model' }] }), /无法核对/)
  assert.throws(() => job.validate({ ...labels, products: [{ ...category, relationship: '涉及' }] }), /关系无效/)
})

test('repairs a product citation within the same row and preserves the original model spelling', async () => {
  const row = { ...report, model: 'SIH-1600B', issues: '涉及 SME‐200MB', conclusion: '客户正在评估 SME-200MB。' }
  const job = prepareCustomerOverview({ ...company, reports: [row] }, await readOverviewOptions())
  const product = { source_id: 'S1', model: 'SME-200MB', category: '光掩模坯板', relationship: '评估', relationship_field: 'conclusion' }
  const [repaired] = job.validate({ ...labels, products: [{ ...product, source_field: 'model' }] }).products
  assert.equal(repaired.model, 'SME-200MB')
  assert.equal(repaired.quote, row.conclusion)
  const options = { ...labels, products: [{ ...product, source_field: 'issues' }, { ...product, source_field: 'conclusion' }] }
  const [original] = job.validate(options).products
  assert.equal(job.validate(options).products.length, 1)
  assert.equal(original.model, 'SME‐200MB')
  assert.match(original.quote, /SME‐200MB/)
  assert.throws(() => job.validate({ ...labels, products: [{ ...product, model: 'SEM-200MB', source_field: 'model' }] }), /与原文不符/)
})

test('does not turn process names into products and keeps explicitly named equipment', async () => {
  const row = { ...report, details: '客户讨论 sputter，并评估 Etching 和 Etching equipment，另评估 SIH-1600B。' }
  const job = prepareCustomerOverview({ ...company, reports: [row] }, await readOverviewOptions())
  const product = { ...evidence, relationship: '评估' }
  const result = job.validate({ ...labels, products: [
    { ...product, model: '', category: 'sputter' },
    { ...product, model: 'Etching', category: '刻蚀设备' },
    { ...product, model: 'Etching', category: 'Etching equipment' },
    { ...product, model: 'SIH-1600B', category: 'sputter' },
  ] })
  assert.deepEqual(result.products.map(({ model, category }) => [model, category]), [
    ['', 'Etching equipment'], ['SIH-1600B', ''],
  ])
})
