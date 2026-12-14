import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import bench from '../../docs/poc/demand-trends/benchmark.json' with { type: 'json' }
import { batches, finalize, parseBatch, type Source, type Decision } from './demandQualification'
import check from '../../docs/poc/demand-trends/check.json' with { type: 'json' }
import { code, score } from './qualificationScore'

const dir = process.argv[2]
if (!dir) throw Error('需要本地验证目录')
function read(name: string) {
  return JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'))
}
const all: Decision[] = []
const audit = []
const cohorts = { regression: bench.regression, holdout: bench.holdout, check }
for (const name of Object.keys(cohorts) as (keyof typeof cohorts)[]) {
  if (name === 'check' && !existsSync(join(dir, 'check-sources.json'))) continue
  const { rows: sources }: { rows: Source[] } = read(name + '-sources')
  const gold = cohorts[name]
  if (sources.length !== Object.keys(gold).length || sources.some((s) => !Object.hasOwn(gold, s.id)))
    throw Error('样本集不一致')
  const { jobs, duplicate } = batches(sources)
  const original = jobs
    .flatMap(({ source }, i) => {
      const file = name + '-' + i
      if (!existsSync(join(dir, file + '.json'))) return []
      const { rows } = read(file)
      if (rows.length !== 1 || rows[0].id !== source.id) throw Error('样本编号不一致')
      return rows
    })
    .concat(duplicate)
  const recovered = name === 'regression' && existsSync(join(dir, 'recovered.json')) ? read('recovered').rows : []
  const merged = [...original, ...recovered].sort(
    (a, b) => sources.findIndex((x) => x.id === a.id) - sources.findIndex((x) => x.id === b.id),
  )
  const out = finalize(sources, merged)
  parseBatch(
    JSON.stringify({ version: '0.1', rows: out }),
    sources.filter((s) => out.some((r) => r.id === s.id)),
  )
  all.push(...out)
  for (const [id, expected] of Object.entries(gold)) {
    const result = out.find((r) => r.id === id)
    const src = sources.find((s) => s.id === id)!
    audit.push({ name, id, expected, actual: code(result), customer: src.customer, date: src.date, result })
  }
  console.log(name, 'first', score(gold, original), 'final', score(gold, out))
  for (const [id, v] of Object.entries(gold)) {
    const got = code(out.find((r) => r.id === id))
    if (got !== v) console.log(id, v, got)
  }
}
for (const key of ['duplicates', 'links', 'separate', 'validation', 'state', 'split'] as const) {
  const failed = Object.entries(bench[key]).filter(([id, value]) => {
    const d = all.find((r) => r.id === id)
    if (!d) return true
    const main = d.items[0]
    switch (key) {
      case 'duplicates':
        return d.route !== '重复' || d.previous !== value
      case 'links':
        return main?.relation !== '延续' || main.prior !== value
      case 'separate':
        return !d.items.length || d.items.some((i) => i.prior === value && i.relation === '延续')
      case 'split':
        return d.items.length !== value
      default:
        return main?.[key] !== value
    }
  })
  console.log(key, failed.length, 'misses of', Object.keys(bench[key]).length, failed)
}

if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(audit, null, 2), { mode: 0o600, flag: 'wx' })
