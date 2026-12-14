import { test } from 'node:test'
import assert from 'node:assert/strict'
import { batches, parseBatch, evaluateBatch, finalize, type Source } from './demandQualification'
import { score } from './qualificationScore'
import example from '../../docs/poc/demand-trends/example.json' with { type: 'json' }
import benchmark from '../../docs/poc/demand-trends/benchmark.json' with { type: 'json' }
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
