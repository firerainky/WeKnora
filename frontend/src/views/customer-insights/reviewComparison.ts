import type { AgentReview, ReviewValue } from './agentReview'

type Bounds = { dimension: string; lo: number; hi: number; left: boolean; right: boolean }
function bounds(value: ReviewValue | null): Bounds | undefined {
  if (!value || (value.kind !== 'number' && value.kind !== 'range')) return
  const unit = value.unit.normalize('NFKC').replace(/\s/g, '').replace(/um/g, 'μm')
  const scale: Record<string, number> = { nm: 1, 'μm': 1000, mm: 1e6, 'Å': 0.1 }
  const [base, time] = unit.split('/')
  const factor = (scale[base] ?? 1) * (time === 's' ? 60 : 1)
  const dimension = (scale[base] ? 'nm' : base) + (time ? '/' + (time === 's' ? 'min' : time) : '')
  const raw = value.raw.normalize('NFKC').replace(/\s/g, '').replace(/um/g, 'μm')
  const numbers = raw.match(/\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)?.map(Number) ?? []
  if (!unit || unit.split('/').length > 2) return
  // Some models express the structured value in the target unit. Recompute from the verbatim measurement.
  const original = raw.match(/^(?:[<>]=?|[≤≥=])?(\d+(?:\.\d+)?)(nm|μm|mm|Å)(?:\/(min|s))?$/)
  if (original && value.kind === 'number') {
    const sourceFactor = scale[original[2]] * (original[3] === 's' ? 60 : 1)
    if (!(Object.hasOwn(scale, base) && !!original[3] === !!time && (!time || ['min','s'].includes(time)) &&
      Math.abs(Number(original[1]) * sourceFactor - value.value * factor) < 1e-8)) throw new Error('单位换算与原文不符')
    if (original[2] !== base || original[3] !== time) {
      return bounds({ ...value, value: Number(original[1]), unit: original[2] + (original[3] ? '/' + original[3] : '') })
    }
  }
  if (unit !== '1' && !raw.endsWith(unit)) return
  if (unit === '1' && /[%°a-zA-Zμ]/.test(raw)) return
  if (value.kind === 'range') {
    if (/^[-−]|±/.test(raw) || numbers.length !== 2 || numbers[0] !== value.low || numbers[1] !== value.high || value.low > value.high) return
    return { dimension, lo: value.low * factor, hi: value.high * factor, left: value.low_inclusive, right: value.high_inclusive }
  }
  const op = { gt: '>', gte: '≥', lt: '<', lte: '≤', eq: '=' }[value.op]
  const actual = raw.replace('>=','≥').replace('<=','≤').match(/[<>≥≤=]/)?.[0] ?? '='
  if (numbers.length !== 1 || numbers[0] !== value.value || actual !== op || /[-±−]/.test(raw.replace(/[eE]-\d+/, ''))) return
  const n = value.value * factor
  return { dimension, lo: op === '<' || op === '≤' ? -Infinity : n, hi: op === '>' || op === '≥' ? Infinity : n,
    left: op !== '>', right: op !== '<' }
}

export function compare(target: ReviewValue | null, observed: ReviewValue | null) {
  const t = bounds(target)
  const o = bounds(observed)
  if (!t || !o || t.dimension !== o.dimension) return 'undetermined'
  if (o.hi < t.lo || o.lo > t.hi || (o.hi === t.lo && !(o.right && t.left)) ||
    (o.lo === t.hi && !(o.left && t.right))) return 'outside'
  if ((o.lo > t.lo || o.lo === t.lo && (!o.left || t.left)) &&
    (o.hi < t.hi || o.hi === t.hi && (!o.right || t.right))) return 'within'
  return 'overlap'
}

type Metric = AgentReview['metrics'][number]
type Reading = Metric['comparisons'][number]
const fmt = (n: number) => String(Number(n.toPrecision(8)))

export function numericalNote(target: ReviewValue | null, c: Reading) {
  const actual = c.observed
  if (!target || !actual || c.evidence_type !== 'measurement' || c.comparability === 'incompatible') return ''
  const t = bounds(target)
  if (!t) return ''
  const spread = actual.raw.match(/^(?:WIW\s*[:：=]?\s*)?±\s*(\d+(?:\.\d+)?)\s*%$/i)
  if (spread && t.dimension === '%' && t.lo === -Infinity && t.hi >= 0 &&
      (actual.kind === 'unparsed' || (actual.kind === 'plus_minus' && actual.center == null &&
        actual.unit === '%' && actual.delta === Number(spread[1])))) {
    const delta = Number(spread[1])
    return delta > t.hi ? '若统计口径一致，超出上限 ' + fmt(delta - t.hi) + ' 个百分点' : '需核对 ± 值与单边限值的统计口径'
  }
  const o = bounds(actual)
  if (!o || t.dimension !== o.dimension || c.numeric_relation === 'undetermined' || c.numeric_relation === 'not_applicable') return ''
  const relation = compare(target, actual)
  if (relation === 'overlap') {
    return o.hi === t.lo || o.lo === t.hi ? '仅区间端点达到目标' : '实测范围与目标部分重合'
  }
  if (relation === 'within') return '数值在目标范围内'
  const below = o.hi <= t.lo
  const delta = below ? t.lo - o.hi : o.lo - t.hi
  if (delta <= 0 || o.lo !== o.hi) return '数值在目标范围外'
  const unit = t.dimension === '%' ? '个百分点' : t.dimension === '1' ? '' : t.dimension
  const percent = below && t.lo > 0 && unit === 'nm/min' ? '（' + fmt(delta / t.lo * 100) + '%）' : ''
  return (below ? '低于下限 ' : '超出上限 ') + fmt(delta) + ' ' + unit + percent
}

export function reviewConclusion(rows: Metric[]) {
  const names = (items: Metric[]) => [...new Set(items.map(m => m.name))].join('、')
  const gaps = rows.filter(m => m.comparisons.some(c => c.evidence_type === 'measurement' &&
    c.comparability !== 'incompatible' && ['outside', 'overlap'].includes(c.numeric_relation)))
  const pending = rows.filter(m => m.status === 'verify')
  const missing = rows.filter(m => m.status === 'no_evidence')
  const conflict = rows.filter(m => m.status === 'conflicting')
  const clarify = rows.filter(m => m.status === 'clarify')
  return [
    gaps.length && names(gaps) + '有实测值落在目标范围外。',
    conflict.length && names(conflict) + '的实测结果不一致。',
    pending.length && '请按客户验收条件' + (pending.length > 1 ? '在同一组样片上' : '') + '复核' + names(pending) + '。',
    missing.length && names(missing) + '暂无直接对照资料。',
    clarify.length && '请确认' + names(clarify) + '的具体要求。',
  ].filter(Boolean).join('')
}

// A follow-up may refer to customer limits but must not introduce a new
// acceptance threshold or infer a ratio with the numerator reversed.
export function supportedQuestion(text: string, demand: string) {
  const limits = (s: string) => s.normalize('NFKC').replace(/\s/g, '')
    .match(/[<>≥≤]=?\d+(?:\.\d+)?[%°a-zA-Zμ/]*|\d+(?:\.\d+)?:\d+(?:\.\d+)?/g) ?? []
  const allowed = new Set(limits(demand))
  return limits(text).every(limit => allowed.has(limit))
}
