import type { ReferenceSourceTarget } from '../../utils/referenceSources'

export const etchingEvidenceFilename = '刻蚀数据（含图片）.md'

const etchingDefinitions = [
  { id: 'rate', label: '刻蚀速率', aliases: '刻蚀速率|蚀刻速率|etch(?:ing)? rate|速率|E\\.R\\.?', unit: 'rate' },
  { id: 'depth', label: '刻蚀深度', aliases: '刻蚀深度|蚀刻深度|etched? depth|深度', unit: 'length' },
  { id: 'loss', label: '停止层损失', aliases: 'AlGaN\\s*(?:损失|loss)|停止层损失', unit: 'length' },
  { id: 'selectivity', label: '选择比', aliases: '选择比|selectivity', unit: 'ratio' },
  { id: 'angle', label: '侧壁角度', aliases: '侧壁(?:角度|垂直度)|side\\s*wall (?:angle|verticality)|LN angle', unit: 'angle' },
  { id: 'wiw', label: '片内均匀性（WIW）', aliases: '片[内內]均[匀一勻](?:性|度)|within[- ]wafer uniformity|\\bWIW\\b', unit: 'percent' },
  { id: 'wtw', label: '片间均匀性（WTW）', aliases: '片[间間]均[匀一勻](?:性|度)|wafer[- ]to[- ]wafer uniformity|\\bWTW\\b', unit: 'percent' },
  { id: 'uniformity', label: '均匀性', aliases: '均[匀一勻](?:性|度)|\\buniformity\\b|Chip Uni\\.', unit: 'percent' },
  { id: 'roughness', label: '粗糙度（Ra）', aliases: '粗糙度(?:\\s*Ra)?|\\bRa\\b', unit: 'length' },
  { id: 'defect', label: '侧壁形貌与缺陷', aliases: 'micro[ -]?trench|footing|残留|再沉积|侧壁平滑|侧壁粗糙', unit: 'text' },
] as const

const depositionDefinitions = [
  { id: 'filmWiw', label: '片内膜厚均匀度（WIW）', aliases: '片[内內](?:膜厚)?(?:均[匀一勻](?:性|度)|分布)|(?:within[- ]wafer (?:thickness )?uniformity|\\bWIW\\b)', unit: 'percent' },
  { id: 'filmWtw', label: '片间膜厚均匀度（WTW）', aliases: '片[间間](?:膜厚)?(?:均[匀一勻](?:性|度)|分布)|(?:wafer[- ]to[- ]wafer (?:thickness )?uniformity|\\bWTW\\b)', unit: 'percent' },
  { id: 'filmUniformity', label: '膜厚均匀度（范围待确认）', aliases: '(?:膜厚)?(?:均[匀一勻](?:性|度)|分布)|(?:thickness )?uniformity', unit: 'percent' },
  { id: 'filmRate', label: '成膜速率', aliases: '(?:成膜|沉积|生长)速率|(?:deposition|growth) rate|速率', unit: 'rate' },
  { id: 'filmMeanThickness', label: '平均膜厚', aliases: '平均(?:膜厚|厚度)|(?:average|mean) (?:film )?thickness', unit: 'length' },
  { id: 'filmThickness', label: '膜厚', aliases: '膜厚|薄膜厚度|厚度|(?:film )?thickness', unit: 'length' },
  { id: 'filmResistivity', label: '平均电阻率', aliases: '(?:平均)?电阻率|(?:mean |average )?resistivity', unit: 'resistivity' },
  { id: 'filmStress', label: '薄膜应力', aliases: '(?:薄膜)?应力|(?:film )?stress', unit: 'text' },
  { id: 'filmCoverage', label: '台阶覆盖率', aliases: '台阶覆盖率|step coverage', unit: 'text' },
  { id: 'filmParticles', label: '微粒', aliases: '微粒|颗粒|particles?', unit: 'text' },
  { id: 'filmRoughness', label: '表面粗糙度', aliases: '(?:表面)?粗糙度|(?:surface )?roughness', unit: 'text' },
] as const

const definitions = [...etchingDefinitions, ...depositionDefinitions]
type Definition = typeof definitions[number]
export type MetricId = Definition['id']
export type ProcessKind = 'etching' | 'deposition'
export type Measurement = { id: MetricId; quote: string; value: string; ratio?: string }
export type ExtractedProcessDemand = { quote: string; material: string; conditions: string[]; targets: Measurement[] }
type Figure = { caption: string; data: string }
export type CaseSource = { libraryId: string; knowledgeId: string; page: number; reference: string }
export function comparisonSourceTarget(
  source: Pick<CaseSource, 'libraryId' | 'knowledgeId'> & { page?: number },
  quote?: string,
): ReferenceSourceTarget {
  return {
    knowledgeId: source.knowledgeId,
    knowledgeBaseId: source.libraryId,
    content: quote,
    anchorText: quote,
    locators: source.page ? [{ type: 'pdf', page: source.page }] : undefined,
  }
}

export type HistoricalCase = {
  id: string; material: string; materialLabel: string; model: string; application: string; configuration: string
  measurements: Measurement[]; historicalRequirements: string; pictures: Figure[]; source?: CaseSource
}
type Interval = { lo: number; hi: number; loClosed: boolean; hiClosed: boolean }
type Judgment = { label: string; tone: 'positive' | 'warning' | 'neutral'; detail?: string }
export type ComparisonRow = { id: string; label: string; target: string; observed: string; judgment: Judgment }
export type EtchingFollowUp = {
  targetIndex: number
  status: 'checked' | 'unavailable' | 'not_searched'
  evidence: { quote: string; conditions?: string; judgment: Judgment; source: ReferenceSourceTarget & { chunkId: string }; revision: number }[]
}
export type ProcessComparisonResult = {
  process?: ProcessKind
  requirement?: Omit<ExtractedProcessDemand, 'targets'>
  cases: { item: HistoricalCase; rows: ComparisonRow[]; size: string; contextIssue: boolean; rank: number }[]
  targets: Measurement[]
  message: string
  followUp?: EtchingFollowUp[]
}

const ratioPattern = /\b([a-z][a-z0-9.+-]*)\s*\/\s*([a-z][a-z0-9.+-]*)(?![a-z0-9.+-])/i
export const normalize = (value: string) => value.replace(/˚/g, '°').normalize('NFKC')
  .replace(/[µu]m\b/gi, 'μm').replace(/[～〜–—]/g, '~').replace(/−/g, '-')
  .replace(/小于等于|不超过|不高于|至多/g, '≤').replace(/大于等于|不低于|不少于|至少/g, '≥')
  .replace(/小于|低于/g, '<').replace(/大于|高于/g, '>')
const numeric = '\\d+(?:\\.\\d+)?'
const units = '(?:[nμ]m\\s*\\/\\s*(?:min|s)|[åa]\\s*\\/\\s*(?:min|s)|[μm]?ω\\s*[·⋅]?\\s*cm|mm|[nμ]m|[åa]|%|°|deg|:1)'
const valuePattern = new RegExp(
  `^(?:[:：]\\s*)?((?:[<>]=?|[≤≥=])?\\s*±?\\s*${numeric}(?:\\s*[-~]\\s*${numeric})?\\s*${units}?)`, 'i',
)
const patterns = {
  etching: new RegExp(etchingDefinitions.map(({ aliases }) => `(${aliases})`).join('|'), 'gi'),
  deposition: new RegExp(depositionDefinitions.map(({ aliases }) => `(${aliases})`).join('|'), 'gi'),
}
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function measurements(text: string, process: ProcessKind = 'etching'): Measurement[] {
  const active = process === 'etching' ? etchingDefinitions : depositionDefinitions
  return text.split(/[；;，,、。\n]+/u).flatMap(fragment => {
    const quote = fragment.replace(/^\s*-\s+/, '').trim().replace(/`/g, '')
    const clause = normalize(quote)
    const rawHeadings = [...clause.matchAll(patterns[process])]
    const metricOf = (match: RegExpMatchArray) => active[match.slice(1).findIndex(value => value !== undefined)]
    const headings = rawHeadings.filter((match, index) => {
      const next = rawHeadings[index + 1]
      if (!next || metricOf(match).id !== metricOf(next).id) return true
      const between = clause.slice(match.index + match[0].length, next.index)
      return !/^[\s(（:：]*$/.test(between)
    })
    if (!headings.length) {
      if (process === 'deposition') return []
      const ratio = ratioPattern.exec(clause)
      const value = ratio && valuePattern.exec(clause.slice(ratio.index + ratio[0].length).trim())?.[1].trim()
      return ratio && value ? [{ id: 'selectivity' as const, value, quote, ratio: `${ratio[1]}/${ratio[2]}` }] : []
    }
    const scopedUniformity = headings.find(match => match[0].toUpperCase() === 'WIW' || match[0].toUpperCase() === 'WTW')
    return headings.flatMap((match, i) => {
      const definition = metricOf(match)
      if ((definition.id === 'uniformity' || definition.id === 'filmUniformity') && scopedUniformity) return []
      const rest = clause.slice(match.index + match[0].length, headings[i + 1]?.index)
        .replace(/^\s*[)）]\s*/, '').replace(/^\s*(?:要求|目标|指标)\s*/i, '').trim()
      const ratioAfter = definition.id === 'selectivity' ? ratioPattern.exec(rest) : null
      const ratioBefore = definition.id === 'selectivity'
        ? new RegExp(`${ratioPattern.source}\\s*$`, 'i').exec(clause.slice(0, match.index)) : null
      const ratio = ratioAfter ?? ratioBefore
      const input = ratioAfter ? rest.slice(ratioAfter.index + ratioAfter[0].length).trim()
        : process === 'deposition' ? rest.replace(/^(?:\(\s*(?:[1-3]\s*(?:σ|sigma)|WIW|WTW)\s*\)\s*)+/i, '') : rest
      const value = valuePattern.exec(input)?.[1].trim()
      // A range in parentheses after a number can carry a different meaning in the source.
      const ambiguous = value && /[(（]\s*[-~]/u.test(input.slice(input.indexOf(value) + value.length))
      // Explicit qualifiers such as a second unit or an additive tolerance require review.
      const qualified = value && /^\s*(?:±|[-~]|[a-zμ°%])/i.test(input.slice(input.indexOf(value) + value.length))
      return [{ id: definition.id, quote, value: ambiguous || qualified ? '' : (value || ''), ratio: ratio ? `${ratio[1]}/${ratio[2]}` : undefined }]
    })
  })
}

export const isRequirementClause = (text: string) => !/无需|不要求|不作要求|不限定|不限|仅供参考|\bnot required\b/i.test(text)

export function demandMeasurements(demand: string, process: ProcessKind = 'etching') {
  return measurements(demand, process).filter(metric => isRequirementClause(metric.quote))
}

function image(line: string, caption: string): Figure[] {
  const match = /^!\[([^\]]*)\]\((data:image\/(?:jpeg|png);base64,[a-z0-9+/=]+)\)$/i.exec(line)
  return match ? [{ caption: caption || match[1], data: match[2] }] : []
}

export function readEtchingCaseDocument(markdown: string): HistoricalCase[] {
  const cases = markdown.replace(/\r\n?/g, '\n').split(/^## /m).slice(1).flatMap(block => {
    const [title, ...lines] = block.trim().split('\n')
    const [materialLabel, model] = title.split('｜').map(value => value.trim())
    const material = materialLabel?.split(/[（(]/)[0].trim()
    if (!material || !model || !lines.includes('### 历史实测')) return []
    const sections = new Map<string, string[]>()
    let section = ''
    for (const line of lines) {
      if (line.startsWith('### ')) section = line.slice(4).trim()
      const body = sections.get(section)
      if (body) body.push(line)
      else sections.set(section, [line])
    }
    const metadata = sections.get('') ?? []
    const figures = sections.get('样品结构与截面图') ?? []
    const pictures = figures.flatMap((line, i) => image(line, figures.slice(0, i).reverse().find(item => item.trim()) || ''))
    return [{
      id: title, material, materialLabel, model,
      application: metadata.find(line => line.startsWith('- 应用领域 '))?.slice('- 应用领域 '.length) ?? '',
      configuration: metadata.find(line => line.startsWith('- 机台 '))?.slice(2) ?? '',
      measurements: measurements(sections.get('历史实测')?.join('\n') || ''),
      historicalRequirements: (sections.get('历史客户要求') ?? []).slice(1).join('\n').trim(),
      pictures,
    }]
  })
  if (!cases.length) throw new Error('资料里未找到可读取的历史刻蚀案例。请核对 Markdown 的案例标题和「历史实测」小节。')
  return cases
}

const materialAliases: Record<string, string[]> = {
  TFLN: ['LN', 'LNOI', 'LiNbO3', '铌酸锂', '鈮酸鋰', 'lithium niobate'],
  InP: ['磷化铟', '磷化銦', 'indium phosphide'],
  'P-GaN': ['p GaN', 'pGaN', 'p型氮化镓', 'p-type GaN'],
  PZT: ['锆钛酸铅', '鋯鈦酸鉛', 'lead zirconate titanate'],
}

export function hasTerm(text: string, term: string) {
  const pattern = /^[\x00-\x7F]+$/.test(term) ? `(?<![a-z0-9-])${escape(term)}(?![a-z0-9-])` : escape(term)
  return new RegExp(pattern, 'i').test(text)
}

const dimension = /\b(\d+(?:\.\d+)?)(?:\s*[-~]\s*(\d+(?:\.\d+)?))?\s*(?:inch(?:es)?\b|英[寸吋]|吋|"|″)/i
function waferSize(text: string) {
  const match = dimension.exec(normalize(text))
  return match ? [Number(match[1]), Number(match[2] || match[1])] as const : undefined
}

function compareSize(demand: string, configuration: string) {
  const target = waferSize(demand)
  const actual = waferSize(configuration)
  if (!target || !actual) return 'unknown'
  return target[0] >= actual[0] && target[1] <= actual[1] ? 'match' : 'different'
}

function numericInterval(value: string, unit: Definition['unit'], target: boolean): Interval | undefined {
  const match = new RegExp(`^(>=|<=|[<>≤≥=])?\\s*(±)?\\s*(${numeric})(?:\\s*[-~]\\s*(${numeric}))?\\s*(${units})?$`, 'i').exec(value)
  if (!match) return
  const [, operator, plusMinus, first, second, rawUnit = ''] = match
  const suffix = rawUnit.toLowerCase().replace(/[\s·⋅]+/g, '')
  const scales: Partial<Record<Definition['unit'], Record<string, number>>> = {
    rate: { 'nm/min': 1, 'μm/min': 1000, 'nm/s': 60, 'μm/s': 60000, 'å/min': 0.1, 'a/min': 0.1, 'å/s': 6, 'a/s': 6 },
    length: { nm: 1, 'μm': 1000, mm: 1e6, 'å': 0.1, a: 0.1 }, angle: { '°': 1, deg: 1 },
    resistivity: { 'μωcm': 1, 'mωcm': 1000, 'ωcm': 1e6 },
    percent: { '%': 1 }, ratio: { '': 1, ':1': 1 },
  }
  const scale = scales[unit]?.[suffix]
  if (scale === undefined || (plusMinus && unit !== 'percent')) return
  const lo = Number(first) * scale
  if (second !== undefined) {
    const hi = Number(second) * scale
    if (operator || plusMinus || lo > hi) return
    return { lo, hi, loClosed: true, hiClosed: true }
  }
  const comparison = operator || (target && plusMinus ? '≤' : '')
  if (comparison === '>' || comparison === '≥' || comparison === '>=') {
    return { lo, hi: Infinity, loClosed: comparison !== '>', hiClosed: false }
  }
  if (comparison === '<' || comparison === '≤' || comparison === '<=') {
    return { lo: -Infinity, hi: lo, loClosed: false, hiClosed: comparison !== '<' }
  }
  if (target && comparison !== '=') return
  return { lo, hi: lo, loClosed: true, hiClosed: true }
}

export function extractQuotedTarget(process: ProcessKind, id: unknown, quote: string, threshold: string): Measurement | undefined {
  const active = process === 'etching' ? etchingDefinitions : depositionDefinitions
  const definition = active.find(metric => metric.id === id)
  if (!definition || !quote.includes(threshold)) return
  const recognized = measurements(quote, process)
  const named = recognized.filter(metric => metric.id === definition.id)
  if (named.length !== 1 || recognized.some(metric => metric.id !== definition.id)) return
  if (!isRequirementClause(quote)) return
  if (!threshold) return named[0].value ? undefined : { ...named[0], quote }
  // Preserve the whole threshold and read bounds from the quote, including suffix notation.
  let value = normalize(threshold.trim().replace(/不小于/g, '≥').replace(/不大于/g, '≤'))
    .replace(/纳米/g, 'nm').replace(/微米/g, 'μm').replace(/毫米/g, 'mm').replace(/分钟/g, 'min').replace(/秒/g, 's')
    .replace(/^(?:at least|no less than)\s+/i, '≥').replace(/^(?:at most|no more than)\s+/i, '≤')
    .replace(/^(?:greater than|more than)\s+/i, '>').replace(/^(?:less than|below)\s+/i, '<')
  const suffix = /\s*(以上|以下|以内)$/.exec(value)
  if (suffix) value = (suffix[1] === '以上' ? '≥' : '≤') + value.slice(0, suffix.index).trim()
  const parsed = numericInterval(value, definition.unit, true)
  if (!parsed && !numericInterval(value, definition.unit, false)) return
  const direct = named[0].value && numericInterval(named[0].value, definition.unit, true)
  if (direct && (!parsed || contrast(direct, parsed) !== 'within' || contrast(parsed, direct) !== 'within')) return
  if (!direct) {
    const prose = normalize(quote)
    const exactThreshold = normalize(threshold)
    // When the ordinary parser cannot bind a threshold, require a single, bounded
    // expression and exclude text that could change the meaning of that number.
    const thresholdAt = prose.indexOf(exactThreshold)
    const remaining = prose.slice(0, thresholdAt) + prose.slice(thresholdAt + exactThreshold.length)
    const before = prose.slice(0, thresholdAt)
    const after = prose.slice(thresholdAt + exactThreshold.length)
    if (thresholdAt < 0 || /[\d.]$/.test(before) || /^[\d.]|^\s*-\s*\d/.test(after)
      || /[<>≤≥=±~]|\d\s*(?:[nμ]m|mm|å|%|°|[μm]?ω)|不小于|不大于|以上|以下|以内|上下|偏差|容差|大约|左右|\b(?:at least|at most|less than|more than)\b/i.test(remaining)) return
    if (/^=/.test(value) && !/^\s*[=＝]/.test(threshold)) return
  }
  if (definition.id === 'selectivity' && !named[0].ratio) return
  return { id: definition.id, quote, value, ratio: named[0].ratio }
}

function contrast(wanted: Interval, observed: Interval) {
  const order = (a: number, b: number) => a === b || Math.abs(a - b) <= Math.max(1, Math.abs(a), Math.abs(b)) * 1e-12
    && Number.isFinite(a) && Number.isFinite(b) ? 0 : Math.sign(a - b)
  const lower = order(observed.lo, wanted.lo)
  const higher = order(observed.hi, wanted.hi)
  if ((lower > 0 || lower === 0 && (!observed.loClosed || wanted.loClosed))
    && (higher < 0 || higher === 0 && (!observed.hiClosed || wanted.hiClosed))) return 'within'
  const below = order(observed.hi, wanted.lo)
  const above = order(observed.lo, wanted.hi)
  if (below < 0 || below === 0 && (!observed.hiClosed || !wanted.loClosed)
    || above > 0 || above === 0 && (!observed.loClosed || !wanted.hiClosed)) return 'outside'
  return 'partial'
}

export function metricLabel(id: MetricId) {
  return definitions.find(metric => metric.id === id)!.label
}

export function processMetricCatalog(process: ProcessKind) {
  return (process === 'etching' ? etchingDefinitions : depositionDefinitions).map(({ id, label }) => [id, label])
}

export function comparisonRowGroups(
  targets: ProcessComparisonResult['targets'],
  { item, rows }: ProcessComparisonResult['cases'][number],
) {
  const requestedIds = new Set(targets.map(target => target.id))
  const supplemental = item.measurements.flatMap(({ id, quote }, index): ComparisonRow[] => {
    const shownInRequestedRows = targets.some((target, rowIndex) => rows[rowIndex]?.observed === quote
      && ((target.id === 'filmThickness' && id === 'filmMeanThickness')
        || (target.id === 'filmUniformity' && id === 'filmWiw')))
    if (!quote.trim() || requestedIds.has(id) || shownInRequestedRows) return []
    return [{ id: `supplemental:${index}`, label: metricLabel(id), target: '', observed: quote,
      judgment: { label: '本次未要求', tone: 'neutral' } }]
  })
  return [
    { key: 'requested', rows: targets.length ? rows : [] },
    { key: 'supplemental', label: '补充实测', rows: supplemental },
  ].filter(group => group.rows.length > 0)
}

export function evaluate(target: Measurement, actual: Measurement | undefined, conditions: boolean): Judgment {
  if (!actual) return { label: '缺实测', tone: 'neutral' }
  const definition = definitions.find(metric => metric.id === target.id)!
  const check = (detail: string): Judgment => ({ label: '口径待确认', tone: 'neutral', detail })
  if (target.id === 'selectivity' && (!target.ratio || target.ratio.toLowerCase() !== actual.ratio?.toLowerCase())) {
    return check('请确认两侧选择比的分子、分母及方向。')
  }
  if (target.id === 'filmWiw' || target.id === 'filmWtw' || target.id === 'filmUniformity') {
    const sigma = (text: string) => /([1-3])\s*(?:σ|sigma)/i.exec(normalize(text))?.[1]
    if (sigma(target.quote) && sigma(target.quote) !== sigma(actual.quote)) {
      return check('历史记录的均匀度算法与客户指定的 σ 口径无法直接对照。')
    }
    if (target.id === 'filmUniformity') return check('请明确要求是片内还是片间，并核对均匀度算法。')
  }
  if (target.id === 'filmThickness' && actual.id === 'filmMeanThickness') {
    return check('历史值是平均膜厚，请确认客户要求约束的是平均值还是每个测点。')
  }
  if (target.id === 'filmResistivity' && !/平均|mean|average/i.test(target.quote)) {
    return check('历史值是平均电阻率，请确认客户要求约束的统计值。')
  }
  const required = numericInterval(target.value, definition.unit, true)
  const observed = numericInterval(actual.value, definition.unit, false)
  if (!required || !observed) return check('请核对单位、阈值或原文中的范围。')
  const outcome = contrast(required, observed)
  const numerical = outcome === 'within' ? '数值满足' : outcome === 'outside' ? '数值未满足' : '与目标部分重叠'
  if (conditions) return check(`${numerical}；客户指定的机台、尺寸或样品类型需与历史条件核对。`)
  if (definition.unit === 'percent') return check(`${numerical}；请核对测点、边缘排除和均匀性算法。`)
  if (target.id === 'angle') return check(`${numerical}；请核对被测侧壁及量角基准。`)
  if (target.id === 'loss' && /\bAlGaN\b/i.test(actual.quote) && !/\bAlGaN\b/i.test(target.quote)) {
    return check(`${numerical}；请确认目标停止层材料为 AlGaN。`)
  }
  if (outcome === 'partial') return check('历史范围或界限与目标部分重叠。')
  return { label: numerical, tone: outcome === 'within' ? 'positive' : 'warning' }
}

export function hasComparableEtchingValue(target: Measurement, actual: Measurement) {
  const definition = etchingDefinitions.find(metric => metric.id === target.id)
  if (!definition || target.id !== actual.id || !numericInterval(target.value, definition.unit, true)
    || !numericInterval(actual.value, definition.unit, false)) return false
  if (target.id === 'selectivity' && (!target.ratio || target.ratio.toLowerCase() !== actual.ratio?.toLowerCase())) return false
  const sigma = /([1-3])\s*(?:σ|sigma)/i.exec(normalize(target.quote))?.[1]
  return !sigma || sigma === /([1-3])\s*(?:σ|sigma)/i.exec(normalize(actual.quote))?.[1]
}

export function readEtchingMeasurementStatement(value: string): Measurement | undefined {
  const line = normalize(value.trim().replace(/[。.]$/, ''))
  const parsed = measurements(line)
  if (parsed.length !== 1 || !parsed[0].value || parsed[0].quote !== line) return
  const [metric] = parsed
  const definition = etchingDefinitions.find(item => item.id === metric.id)
  if (!definition || !new RegExp(`^(?:${definition.aliases})`, 'i').test(line) || !line.endsWith(metric.value)) return
  return metric
}

export function etchingModels(text: string) {
  return [...normalize(text).matchAll(/\b(?:NE[ -]?\d+[a-z]*|NLD[ -]?\d+[a-z]*|uGmni[ -]?\d+[a-z]*)\b/gi)].map(match => match[0])
}

export function compareEtchingDemand(cases: HistoricalCase[], demand: string, extraction?: ExtractedProcessDemand): ProcessComparisonResult {
  const text = normalize(demand)
  const targets = extraction?.targets ?? demandMeasurements(demand)
  // A slash-qualified mask or stop layer is context, not a second etch-material request.
  const materialText = normalize(extraction?.material ?? demand).replace(
    /(\b[a-z][a-z0-9.+-]*)\s*\/\s*[a-z][a-z0-9.+-]*(?=\s*(?:[<>≤≥=]|选择比|selectivity))/gi, '$1',
  )
  const matched = cases.filter(item => [
    item.material, item.materialLabel.match(/[（(]([^）)]+)[）)]/)?.[1] || '', ...(materialAliases[item.material] ?? []),
  ].some(term => term && hasTerm(materialText, term)))
  const materials = new Set(matched.map(item => item.material.toLowerCase()))
  if (materials.size !== 1 || /成膜|沉积|溅射|蒸镀|\b(?:sputter|deposition|PECVD)\b/i.test(text) && !/刻蚀|蚀刻|etch/i.test(text)) {
    return { cases: [], targets, message: materials.size > 1 ? '检测到多个材料，请一次输入一种材料的要求。'
      : '当前没有找到同材料的刻蚀案例。可以在需求里写出被刻材料，例如 InP、P-GaN、TFLN 或 PZT。' }
  }
  const modelKey = (model: string) => model.replace(/[^a-z0-9]/gi, '').toLowerCase()
  const requestedModels = etchingModels(text).map(modelKey)
  const requestedCarrier = /晶圆|晶圓|\bwafer\b/i.test(text) ? 'wafer' : /裸片|\bchip\b|\bdie\b/i.test(text) ? 'chip' : ''
  const results = matched.map(item => {
    const size = compareSize(text, item.configuration)
    const modelMatch = requestedModels.includes(modelKey(item.model))
    const carrierDiffers = requestedCarrier && !item.configuration.toLowerCase().includes(`样品类型 ${requestedCarrier}`)
    const contextIssue = size === 'different' || (requestedModels.length > 0 && !modelMatch)
      || (!!waferSize(text) && size === 'unknown') || !!carrierDiffers
    const rows = (targets.length ? targets : item.measurements).map((target, index): ComparisonRow => {
      const candidates = item.measurements.filter(result => result.id === target.id)
      const actual = targets.length ? candidates.length === 1 ? candidates[0] : undefined : target
      return {
        id: `${target.id}:${index}`, label: definitions.find(metric => metric.id === target.id)!.label,
        target: targets.length ? target.quote : '', observed: actual?.quote || '',
        judgment: targets.length ? candidates.length > 1 ? { label: '口径待确认', tone: 'neutral', detail: '该案例有多条同名实测，请核对测量条件。' }
          : evaluate(target, actual, contextIssue) : { label: '待补充目标', tone: 'neutral' },
      }
    })
    return { item, rows, size, contextIssue, rank: (modelMatch ? 2 : 0) + (size === 'match' ? 1 : 0) }
  }).sort((a, b) => b.rank - a.rank)
  return { cases: results, targets, message: targets.length ? '' : '已找到同材料案例。可补充可量化目标，例如「刻蚀速率 ≥100 nm/min」，再逐项比对。' }
}
