import * as XLSX from 'xlsx'
import test from 'node:test'
import assert from 'node:assert/strict'
import { identifyParties } from './trendParties'
import { type TrendRecord, extractTrendBatch, trendWorkbookRecords } from './customerTrendModel'
import { TrendModelResponseError } from './customerTrendResponse'

const fields = { company: '甲大学物理学院', notes: '李老师关注刻蚀，张老师负责成膜，乙公司签订采购合同。' }
const rec: TrendRecord = {
  source: { id: 'a', kind: 'lead', company: fields.company, date: '', row: 2, sheet: '展会', documentId: '1' },
  fields,
}
function makeItems() {
  return extractTrendBatch(
    [
      {
        id: 'S1',
        items: ['李老师关注刻蚀', '张老师负责成膜'].map((quote) => ({
          quote,
          title: quote,
          owner: null,
          progress: '',
          stage: 'interest',
          materials: [],
          processes: [],
          products: [],
          applications: [],
          pairs: [],
        })),
      },
    ],
    [rec],
  )
}
test('binds contacts by task and checks buyer evidence against the original row', async () => {
  const items = makeItems()
  const common = { subject: '甲大学', unit: '物理学院' }
  await identifyParties(items, [rec], async (_, input, validate) => {
    assert.deepEqual((input as { sources: { fields: unknown }[] }).sources[0].fields, fields)
    return validate([
      { ...common, id: 'D2', contact: '张老师', buyer: '乙公司', evidence: '乙公司签订采购合同' },
      { ...common, id: 'D1', contact: '李老师', buyer: '甲大学', evidence: '李老师关注刻蚀' },
    ])
  })
  assert.equal(items[0].owner?.name, '甲大学')
  assert.equal(items[0].observation.parties?.buyer, '')
  assert.equal(items[0].observation.parties?.contact, '李老师')
  assert.equal(items[0].attributionIssue, undefined)
  assert.equal(items[1].observation.parties?.buyer, '乙公司')
  assert.equal(items[1].observation.parties?.unit, '物理学院')
})
test('does not invent a subject or use a different task twice', async () => {
  const items = makeItems()
  await assert.rejects(
    identifyParties(items, [rec], async (_, __, validate) => validate([{ id: 'D1' }, { id: 'D1' }])),
    TrendModelResponseError,
  )
  await identifyParties(items, [rec], async (_, __, validate) =>
    validate([
      { id: 'D1', subject: '丙大学' },
      { id: 'D2', subject: '甲大学', issue: '买方未具名' },
    ]),
  )
  assert.equal(items[0].owner, null)
  assert.equal(items[0].attributionIssue, '主体不明')
  assert.equal(items[1].attributionIssue, '买方未具名')
})

test('keeps the registered visitor distinct from staff and only uses witnessed attendees', async () => {
  const items = makeItems()
  await identifyParties(items, [{ ...rec, registeredContact: '李女士' }], async (_, __, validate) =>
    validate([
      { id: 'D1', subject: '甲大学' },
      { id: 'D2', subject: '甲大学' },
    ]),
  )
  assert.equal(items[0].observation.parties?.contact, '李女士')
  await identifyParties(items, [{ ...rec, registeredContact: fields.company }], async (_, __, validate) =>
    validate([
      { id: 'D1', subject: '甲大学' },
      { id: 'D2', subject: '甲大学' },
    ]),
  )
  assert.equal(items[0].observation.parties?.contact, '')
  assert.equal(items[0].attributionIssue, undefined)
  await identifyParties(items, [{ ...rec, attendees: '王主任、张老师' }], async (_, __, validate) =>
    validate([
      { id: 'D1', subject: '甲大学', contact: '王主任' },
      { id: 'D2', subject: '甲大学', contact: '赵先生' },
    ]),
  )
  assert.equal(items[0].observation.parties?.contact, '王主任')
  assert.equal(items[1].observation.parties?.contact, '')
})

test('workbooks supply the customer contact without importing sales staff or telephone numbers', () => {
  const load = (kind: 'lead' | 'report', headers: string[], row: string[]) => {
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([headers, row]), '合并')
    return trendWorkbookRecords(
      { id: 'doc', name: 'book.xlsx', type: 'xlsx', digest: 'abc' },
      XLSX.write(book, { type: 'array', bookType: 'xlsx' }),
      kind,
    )[0]
  }
  const lead = load(
    'lead',
    ['会社名', '3. 客先名', '担当者', '電話番号', 'コメント(商談明細)'],
    ['甲大学', '张老师', '销售甲', '123456', '关注刻蚀'],
  )
  assert.equal(lead.registeredContact, '张老师')
  assert.doesNotMatch(JSON.stringify(lead), /销售甲|123456/)
  const report = load(
    'report',
    ['客户名称', '营业活动区分', '面会者', '同行者'],
    ['甲大学', '拜访', '王主任、张老师', '销售乙'],
  )
  assert.equal(report.attendees, '王主任、张老师')
  assert.doesNotMatch(JSON.stringify(report), /销售乙/)
})

test('a hypothetical purchase and an unnamed off-campus company do not establish the actual buyer', async () => {
  const items = makeItems()
  const conditional = 'もし納入できなければ、乙公司は他社装置を購入する'
  const unnamed = '李教授在外成立的公司'
  const report = { ...rec, fields: { ...fields, details: [conditional, unnamed + '购买'] } }
  await identifyParties(items, [report], async (_, __, validate) =>
    validate([
      { id: 'D1', subject: '甲大学', buyer: '乙公司', evidence: conditional },
      { id: 'D2', subject: '甲大学', buyer: unnamed, evidence: unnamed + '购买' },
    ]),
  )
  assert.equal(items[0].observation.parties?.buyer, '')
  assert.equal(items[0].attributionIssue, undefined)
  assert.equal(items[1].observation.parties?.buyer, '')
  assert.equal(items[1].attributionIssue, '买方未具名')
})
