import { test } from 'node:test'
import assert from 'node:assert/strict'
import { batches, parseBatch, evaluateBatch, finalize, type Source } from './demandQualification'
import { score } from './qualificationScore'
import example from '../../docs/poc/demand-trends/example.json' with { type: 'json' }
import benchmark from '../../docs/poc/demand-trends/benchmark.json' with { type: 'json' }
import check from '../../docs/poc/demand-trends/check.json' with { type: 'json' }

test('additional evaluation uses 20 unseen worksheet rows', () => {
  assert.equal(Object.keys(check).length, 20)
  for (const id of Object.keys(check)) {
    assert.ok(!Object.hasOwn(benchmark.regression, id) && !Object.hasOwn(benchmark.holdout, id))
  }
})
const sources: Source[] = [
  '石英刻蚀深度需要 80 nm',
  '同一批石英 80 nm 刻蚀正在打样，设备预算申请中',
  '同一批石英 80 nm 刻蚀正在打样，设备预算申请中',
].map((备注, i) => ({
  id: 'S' + (i + 1),
  date: i ? '2026-03-02' : '2026-03-01',
  customer: '甲',
  kind: '展会',
  fields: { 备注 },
}))
const parse = () => parseBatch(JSON.stringify(example), sources)
test('frozen benchmark has 40 regression and 24 distinct holdout IDs', () => {
  assert.equal(Object.keys(benchmark.regression).length, 40)
  assert.equal(Object.keys(benchmark.holdout).length, 24)
  assert.equal(new Set([...Object.keys(benchmark.regression), ...Object.keys(benchmark.holdout)]).size, 64)
})
test('separates event, technical and business facts and folds exact duplicate records', () => {
  assert.deepEqual(batches(sources).duplicate, [parse()[2]])
  assert.equal(batches(sources.map((r) => ({ ...r, date: '' }))).duplicate.length, 0)
  assert.equal(batches(sources.map((r) => ({ ...r, customer: r.id }))).duplicate.length, 0)
})
test('reject missing rows, invented quotes and future or unrelated links', () => {
  const raw = JSON.stringify(example)
  assert.throws(() => parseBatch(raw, sources.slice(1)))
  assert.throws(() => parseBatch(raw.replace('80 nm', '90 nm'), sources))
  assert.throws(() => parseBatch(raw.replace('"prior":"S1"', '"prior":"S3"'), sources))
  assert.throws(() =>
    parseBatch(
      raw,
      sources.map((r, i) => (i ? r : { ...r, customer: '乙' })),
    ),
  )
})
test('replay restores prior from main item and evidence from current record only', async () => {
  const row = parse()[1]
  row.id = 'S1'
  row.previous = null
  row.items[0].prior = 'H1'
  const result = await evaluateBatch({ source: sources[1], history: [sources[0]] }, async () =>
    JSON.stringify({ version: '0.1', rows: [{ ...row, items: [{ ...row.items[0], evidence: [1] }] }] }),
  )
  assert.equal(result.rows[0].previous, 'S1')
  assert.equal(result.rows[0].items[0].evidence[0], sources[1].fields.备注)
})
test('reject invalid evidence indices even after retries', async () => {
  const raw = JSON.stringify({
    version: '0.1',
    rows: [{ ...parse()[0], items: [{ ...parse()[0].items[0], evidence: [2] }] }],
  })
  await assert.rejects(
    evaluateBatch({ source: sources[0], history: [] }, async () => raw),
    /越界/,
  )
})
test('project route requires commercial evidence, and failures stay in score denominator', () => {
  const r = parse()[0]
  r.route = '项目'
  const out = finalize(sources, [r])
  assert.equal(out[0].route, '技术')
  assert.deepEqual(score({ S1: '技术30', S2: '项目23' }, out).route, [1, 2])
  assert.deepEqual(score({ S1: '技术30', S2: '项目23' }, out).fn, ['S2'])
})
test('promote a dated equipment plan only if it is not conditional or cancelled', () => {
  for (const [结论, expected] of [
    ['Q2 に2台追加する予定', '项目'],
    ['Q2 に2台追加する予定なし', '技术'],
    ['Q2 に2台追加する予定、延期', '技术'],
  ]) {
    const r = parse()[0]
    r.route = '技术'
    r.items[0].business = 'B2'
    const [result] = finalize([{ ...sources[0], kind: '营业', fields: { 结论 } }], [r])
    assert.equal(result.route, expected)
  }
})
test('a feasibility condition does not establish a purchase', () => {
  const r = parse()[0]
  r.route = '项目'
  r.items[0].business = 'B3'
  const [result] = finalize([{ ...sources[0], kind: '营业', fields: { 正文: '技术论证后即可采购' } }], [r])
  assert.equal(result.route, '技术')
  assert.equal(result.items[0].business, 'B2')
})
test('count first B3 once across later validation and price negotiations, keeping separate projects', () => {
  const events = ['价格咨询', '预算已批', '技术验证', '价格谈判', '独立项目'].map((目的, i) => ({
    ...sources[0],
    id: 'x' + i,
    date: '2026-04-0' + (i + 1),
    kind: '营业',
    fields: { 目的, 型号: 'XYZ-15' },
  }))
  const rows = events.map(({ id }, i) => {
    const row = parse()[0]
    row.id = id
    row.route = i ? '项目' : '选型'
    row.items[0].business = i ? 'B3' : 'B2'
    if (i && i < 4) {
      row.items[0].relation = '延续'
      row.previous = row.items[0].prior = i === 2 ? 'x1' : 'x0'
    }
    return row
  })
  const out = finalize(events, rows)
  assert.deepEqual(
    out.map((r) => r.route),
    ['选型', '项目', '进展', '进展', '项目'],
  )
  assert.equal(out[3].previous, 'x1')
})
test('fold explicit subitems with validated evidence but reject unrelated IDs', async () => {
  const row = parse()[0]
  const run = (id: string) =>
    evaluateBatch({ source: sources[0], history: [] }, async () =>
      JSON.stringify({
        version: '0.1',
        rows: ['S1', id].map((id) => ({ ...row, id, route: '观察', items: [{ ...row.items[0], evidence: [1] }] })),
      }),
    )
  assert.equal((await run('S1-2')).rows[0].items.length, 2)
  await assert.rejects(run('S2'), /漏行/)
})
test('accept the stock route alias only for unambiguous existing equipment', async () => {
  const row = parse()[0]
  const run = (business: string | null) =>
    evaluateBatch({ source: sources[0], history: [] }, async () =>
      JSON.stringify({
        version: '0.1',
        rows: [{ ...row, route: '存量', items: [{ ...row.items[0], state: '存量', business, evidence: [1] }] }],
      }),
    )
  assert.equal((await run(null)).rows[0].route, '分流')
  await assert.rejects(run('B3'), /结构错误/)
})
