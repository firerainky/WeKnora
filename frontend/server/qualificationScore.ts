import type { Decision } from './demandQualification'
export function code(row?: Decision) {
  if (!row) return '失败--'
  const item = row.items[0]
  return row.route + (item?.technical.slice(-1) ?? '-') + (item?.business?.slice(-1) ?? '-')
}
export function score(expected: Record<string, string>, rows: Decision[]) {
  const byId = new Map(rows.map((r) => [r.id, r]))
  if (byId.size !== rows.length || rows.some((r) => !Object.hasOwn(expected, r.id))) throw Error('样本编号无效')
  const pairs = Object.entries(expected).map(([id, truth]) => ({ id, truth, pred: code(byId.get(id)) }))
  const part = (fn: (v: string) => string, all = false) => {
    const set = pairs.filter((p) => all || p.truth !== '重复--')
    return [set.filter((p) => fn(p.truth) === fn(p.pred)).length, set.length]
  }
  const project = (v: string) => v.startsWith('项目')
  const tp = pairs.filter((p) => project(p.truth) && project(p.pred)).length
  const fp = pairs.filter((p) => !project(p.truth) && project(p.pred)).map((p) => p.id)
  const fn = pairs.filter((p) => project(p.truth) && !project(p.pred)).map((p) => p.id)
  return {
    route: part((v) => v.slice(0, -2), true),
    technical: part((v) => v.slice(-2, -1)),
    business: part((v) => v.slice(-1)),
    exact: part((v) => v, true),
    tp,
    fp,
    fn,
  }
}
