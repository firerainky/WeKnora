import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import labels from '../../docs/poc/demand-trends/technical-check.json' with { type: 'json' }
import { classifyTechnical } from '../src/views/customer-insights/technicalGrade'
import { technicalEvidence, type Decision, type Source } from './demandQualification'

const [dir, baseline, fresh, output] = process.argv.slice(2)
if (!output) throw Error('需要回归目录、上轮审计 JSON、新样本来源 JSON 和新的输出路径')
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
type Audit = { name: string; id: string; expected: string; customer: string; actual: string; result: Decision }
const old: Audit[] = read(baseline)
const sources: Source[] = ['regression', 'holdout', 'check'].flatMap(
  (n) => read(join(dir, n + '-sources.json')).rows,
)
const extra: Source[] = read(fresh).rows
const priorCustomers = new Set(old.map((x) => x.customer))
if (
  old.length !== 84 ||
  new Set(old.map((x) => x.id)).size !== 84 ||
  extra.length !== Object.keys(labels).length ||
  new Set(extra.map((x) => x.id)).size !== extra.length ||
  extra.some(
    (x) => !Object.hasOwn(labels, x.id) || priorCustomers.has(x.customer) || old.some((r) => r.id === x.id),
  ) ||
  new Set(extra.map((x) => x.customer)).size !== extra.length
)
  throw Error('样本集或客户隔离校验失败')
const regression = old
  .filter((x) => x.expected !== '重复--')
  .map((x) => {
    const s = sources.find((s) => s.id === x.id)!
    if (!x.result?.items[0] || s.customer !== x.customer) throw Error('回归来源不匹配 ' + x.id)
    const evidence = technicalEvidence(s, x.result, x.result.items[0])
    return {
      id: s.id,
      customer: s.customer,
      expected: 'T' + x.expected.at(-2),
      previous: 'T' + x.actual.at(-2),
      ...classifyTechnical(evidence),
    }
  })
const check = extra.map((s) => {
  const evidence =
    s.kind === '展会' ? [s.fields.备注] : [s.fields.目的, s.fields.正文, s.fields.结论, s.fields.问题]
  return {
    id: s.id,
    customer: s.customer,
    expected: labels[s.id as keyof typeof labels],
    ...classifyTechnical(evidence.filter(Boolean).flatMap((v) => v.split(/\r?\n/))),
  }
})
for (const group of [regression, check]) {
  console.log(group.filter((x) => x.grade === x.expected).length, '/', group.length)
  for (const x of group.filter((x) => x.grade !== x.expected)) console.log(x.id, x.expected, x.grade)
}
writeFileSync(output, JSON.stringify({ regression, check }, null, 2), { flag: 'wx', mode: 0o600 })
