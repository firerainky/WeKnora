import * as XLSX from 'xlsx'
import type { KnowledgeReferenceLike } from '@/utils/referenceSources'

export const etchingWorkbookName = '刻蚀数据.xlsx'
const worksheetName = '刻蚀对应汇总'

const metrics = [
  { id: 'rate', label: '刻蚀速率', heading: 'Rate', aliases: '刻蚀速率|蚀刻速率|エッチング速度|etch(?:ing)? rate' },
  { id: 'depth', label: '刻蚀深度', heading: 'Etched Depth', aliases: '刻蚀深度|蚀刻深度|etched? depth' },
  { id: 'selectivity', label: '选择比', heading: 'Selectivity', aliases: '选择比|selectivity' },
  { id: 'angle', label: '侧壁角度 / 垂直度', heading: 'SideWall Angle', aliases: '侧壁(?:角度|垂直度)|sidewall (?:angle|verticality)' },
  { id: 'wiw', label: '片内均匀性（WIW）', heading: '均匀性', aliases: '片[内內]均[匀一勻]性|within[- ]wafer uniformity|WIW' },
  { id: 'wtw', label: '片间均匀性（WTW）', heading: '均匀性', aliases: '片[间間]均[匀一勻]性|wafer[- ]to[- ]wafer uniformity|WTW' },
] as const
type Metric = typeof metrics[number]
type MetricId = Metric['id']

export type EtchingWorkbookSource = { blob: Blob; sheet: string; row: number; material: string }

export type EtchingWorkbookCase = {
  source: KnowledgeReferenceLike
  sheet: string
  row: number
  material: string
  application: string
  model: string
  stage: string
  size: string
  carrier: string
  historicalSpec: string
  metrics: { id: MetricId; label: string; customer: string; observed: string; cell: string; normalizedObserved?: string; assessment: string; tone: 'neutral' | 'warning' | 'positive' }[]
}

const aliasesByMaterial: Record<string, string[]> = {
  InP: ['磷化铟', '磷化銦', 'indium phosphide'],
  TFLN: ['薄膜铌酸锂', 'thin-film lithium niobate'],
  'P-GaN': ['p型氮化镓', 'p-type GaN'],
  PZT: ['锆钛酸铅', '鉛鋯鈦酸鹽'],
}

export function isEtchingWorkbook(item: KnowledgeReferenceLike) {
  return [item.knowledge_filename, item.knowledge_title].includes(etchingWorkbookName) && !!item.knowledge_id
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const normalize = (text: string) => text.replace(/˚/g, '°').normalize('NFKC').replace(/[µu]m/gi, 'μm').replace(/[～〜–—−]/g, '~')
const numberPattern = '-?\\d+(?:\\.\\d+)?'
const unitPattern = 'μm/min|nm/min|μm/s|nm/s|mm|μm|nm|%|°|:1'

function customerMetric(metric: Metric, text: string) {
  for (const match of text.matchAll(new RegExp(`(?:${metric.aliases})\\s*(?:[（(](?:WIW|WTW)[）)]\\s*)?(?:要求|目标|指标)?\\s*[:：]?\\s*([^、。；;，,\\n]+)`, 'gi'))) {
    const value = match[1].trim()
    if (/^(?:[<>≤≥±=]+\s*)?[0-9]/.test(normalize(value))) return value.slice(0, 100)
  }
  return ''
}

const numberWithUnit = new RegExp(`^(>=|<=|≥|≤|>|<|±|=)?\\s*(${numberPattern})(?:\\s*[~-]\\s*(${numberPattern}))?\\s*(${unitPattern})?$`, 'i')

function amount(raw: string, id: MetricId) {
  const match = numberWithUnit.exec(normalize(raw).trim())
  if (!match) return
  const units = match[4]?.toLowerCase() || ''
  const scale = id === 'rate' ? ({ 'nm/min': 0.001, 'μm/min': 1, 'nm/s': 0.06, 'μm/s': 60 })[units]
    : id === 'depth' ? ({ nm: 0.001, 'μm': 1, mm: 1000 })[units]
      : id === 'angle' ? (units === '°' ? 1 : undefined)
        : id === 'wiw' || id === 'wtw' ? (units === '%' ? 1 : undefined)
          : (!units || units === ':1' ? 1 : undefined)
  if (scale === undefined) return
  const first = Number(match[2]) * scale
  const second = match[3] == null ? first : Number(match[3]) * scale
  return { lower: Math.min(first, second), upper: Math.max(first, second), operator: match[1] || '' }
}

function assessedMetric(id: MetricId, customer: string, observed: string): Pick<EtchingWorkbookCase['metrics'][number], 'assessment' | 'tone'> {
  if (!customer) return { assessment: '本次需求未指定', tone: 'neutral' }
  if (!observed) return { assessment: '该行未记录此指标', tone: 'neutral' }
  const target = amount(customer, id)
  const actual = amount(observed, id)
  if (!target || !actual || target.lower !== target.upper || !['', '=', '±'].includes(actual.operator)) {
    return { assessment: '原值已定位，需确认量化口径', tone: 'neutral' }
  }
  const threshold = target.lower
  const epsilon = Math.max(1, Math.abs(threshold)) * 1e-12
  const compare = (value: number) => {
    const delta = value - threshold
    const sign = Math.abs(delta) <= epsilon ? 0 : Math.sign(delta)
    switch (target.operator) {
      case '≥': case '>=': return sign >= 0
      case '>': return sign > 0
      case '≤': case '<=': case '±': return sign <= 0
      case '<': return sign < 0
      case '=': return sign === 0
      default: return undefined
    }
  }
  const lower = compare(actual.lower)
  const upper = compare(actual.upper)
  if (lower === undefined || upper === undefined) return { assessment: '需确认客户允许范围', tone: 'neutral' }
  if (lower !== upper || (!lower && target.operator === '=' && actual.lower < threshold && actual.upper > threshold)) {
    const boundary = upper && Math.abs(actual.upper - threshold) <= epsilon ? '，仅上限到达目标' : ''
    return { assessment: `历史范围部分落在目标之外${boundary}`, tone: 'warning' }
  }
  if (lower) return { assessment: '历史数值满足目标，适用性待确认', tone: 'positive' }
  if (actual.lower === actual.upper) {
    const gap = Number(Math.abs(actual.lower - threshold).toFixed(6))
    const unit = id === 'rate' ? ' μm/min' : id === 'depth' ? ' μm' : id === 'angle' ? '°'
      : id === 'wiw' || id === 'wtw' ? ' 个百分点' : ''
    if (gap && unit) {
      return { assessment: `历史实测${actual.lower < threshold ? '低' : '高'} ${gap}${unit}`, tone: 'warning' }
    }
  }
  return { assessment: '历史实测未达到目标', tone: 'warning' }
}

function measured(metric: Metric, text: string) {
  if (metric.id === 'wiw' || metric.id === 'wtw') {
    return new RegExp(`\\b${metric.id}\\s*[:：]\\s*([^\\n;；,，]+)`, 'i').exec(text)?.[1].trim() || ''
  }
  return text.trim()
}

export function readEtchingWorkbookReview(bytes: ArrayBuffer, source: KnowledgeReferenceLike, demand: string): EtchingWorkbookCase[] {
  if (!/(?:刻蚀|蚀刻|エッチング|\betch(?:ing)?\b)/i.test(demand)) return []
  const customers = new Map(metrics.map(metric => [metric.id, customerMetric(metric, demand)]))
  if (![...customers.values()].some(Boolean)) return []
  const sheet = XLSX.read(bytes, { type: 'array' }).Sheets[worksheetName]
  if (!sheet?.['!ref']) return []
  const range = XLSX.utils.decode_range(sheet['!ref'])
  const merges = sheet['!merges'] ?? []
  const text = (r: number, c: number) => {
    const merge = merges.find(item => r >= item.s.r && r <= item.e.r && c >= item.s.c && c <= item.e.c)
    const cell = sheet[XLSX.utils.encode_cell(merge ? merge.s : { r, c })]
    return cell ? XLSX.utils.format_cell(cell).trim() : ''
  }
  // Verify the workbook's named column groups before using cell coordinates.
  const header = [text(0, 0), text(0, 2), text(0, 3), text(0, 5), text(0, 10), ...metrics.slice(0, 5).map((metric, i) => text(2, 5 + i))]
  const expected = ['应用领域', '材料', '客户Spec要求', 'URCS Dome或现地调试结果', '机台', ...metrics.slice(0, 5).map(metric => metric.heading)]
  if (expected.some((value, i) => value !== header[i])) return []

  const matches: EtchingWorkbookCase[] = []
  for (let r = 3; r <= range.e.r; r++) {
    const material = text(r, 2)
    const model = text(r, 10)
    if (!material || !model) continue
    const names = [material, ...(aliasesByMaterial[material] || [])]
    if (!names.some(name => new RegExp(/^[\x00-\x7F]+$/.test(name)
      ? `(?:^|[^a-z0-9._+-])${escape(name)}(?=$|[^a-z0-9._+-])` : escape(name), 'i').test(demand))) continue

    const caseMetrics = metrics.map((metric, index) => {
      const customer = customers.get(metric.id) || ''
      const column = 5 + Math.min(index, 4)
      const observed = measured(metric, text(r, column))
      const amountInMicrometers = metric.id === 'rate' && /nm\/min$/i.test(observed) ? amount(observed, 'rate') : undefined
      const normalizedObserved = amountInMicrometers && amountInMicrometers.lower === amountInMicrometers.upper
        ? `${amountInMicrometers.operator}${Number(amountInMicrometers.lower.toFixed(6))} μm/min` : undefined
      return { id: metric.id, label: metric.label, customer, observed, cell: XLSX.utils.encode_cell({ r, c: column }), normalizedObserved,
        ...assessedMetric(metric.id, customer, observed) }
    })
    matches.push({
      source: {
        ...source, id: undefined, source_chunk_id: undefined, content: material,
        source_locators: [{ type: 'sheet', mapping: 'exact', sheet: worksheetName, row_start: r + 1, row_end: r + 1, quote: material }],
      },
      sheet: worksheetName, row: r + 1, material, model, application: [...new Set([text(r, 0), text(r, 1)].filter(Boolean))].join(' / '),
      stage: text(r, 11), size: text(r, 12), carrier: text(r, 13), historicalSpec: text(r, 3), metrics: caseMetrics,
    })
  }
  // A single input must identify the material for all its targets before they
  // can be compared with one workbook record or several records of that material.
  return new Set(matches.map(item => item.material)).size === 1 ? matches : []
}
