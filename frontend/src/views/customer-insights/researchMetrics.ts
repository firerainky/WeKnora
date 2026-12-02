import type { KnowledgeReferenceLike } from '@/utils/referenceSources'
import { trendLabelKey } from './demandTrends'

const metrics = [
  { name: '片内均匀性', aliases: /片内均[匀一]性|晶圆内均[匀一]性|面内均一性|within[- ]wafer uniformity|wiw uniformity/iu },
  { name: '尺寸均匀性', aliases: /(?:cd|关键尺寸|线宽)\s*(?:uniformity|均[匀一]性)/iu },
  { name: '均匀性', aliases: /均[匀一]性|均一度|\buniformity\b/iu },
  { name: '侧壁垂直度', aliases: /(?:侧壁|側壁)(?:垂直度|角度)|垂直度|sidewall angle|\bverticality\b/iu },
  { name: '低损伤', aliases: /低损伤|低損傷|表面损伤|等离子体损伤|low[- ]damage|plasma damage/iu },
  { name: '高深宽比', aliases: /(?:高)?深宽比|高アスペクト比|(?:high[- ])?aspect ratio/iu },
  { name: '膜厚', aliases: /膜厚|薄膜厚度|(?:film|layer) thickness/iu },
  { name: '工艺温度', aliases: /温度(?:上限|下限)?|temperature/iu },
  { name: '选择比', aliases: /选择比|選択比|selectivity/iu },
  { name: '工艺速率', aliases: /(?:刻蚀|成膜|沉积|エッチング)速率|(?:etch|deposition) rate/iu },
  { name: '极限真空', aliases: /极限真空|极限压[力强]|到達圧|ultimate (?:vacuum|pressure)/iu },
  { name: '颗粒控制', aliases: /颗粒(?:数|控制)?|パーティクル|particle(?: count)?/iu },
  { name: '工艺窗口', aliases: /工艺窗口|プロセスウィンドウ|process window|\brecipe\b/iu },
]

export type ResearchMetric = {
  name: string
  expression: string
  operator: string
  value: number | null
  upper?: number
  sourceId?: string
  unit: string
  method: string
  conditions: string
}

const values = /^\s*(?:要求|目标|需|为|[:]|实测(?:值)?|测得|达(?:到)?)?\s*(<=|>=|≤|≥|<|>|=|不超过|不低于|小于|大于|至少|至多)?\s*([+-]?\d+(?:\.\d+)?)\s*(%|°[CF]?|μm|um|nm|mm|cm|nm\/min|μm\/min|rpm|mPa|kPa|Pa|Torr|ppm)(?![a-z/])/iu
const unitKey = (unit: string) => /pa$/iu.test(unit) ? unit : unit.toLowerCase().replace(/^um$/, 'μm')
const operatorKey: Record<string, string> = { '<=': '≤', '>=': '≥', 不超过: '≤', 至多: '≤', 不低于: '≥', 至少: '≥', 小于: '<', 大于: '>' }

export function researchMetrics(text: string): ResearchMetric[] {
  const normalized = text.normalize('NFKC')
  const methods = [...normalized.matchAll(/(?:测试方法|测量方法|量测方法|measurement method|test method)\s*:\s*([^;\n。]+)/giu)]
  const testConditions = [...normalized.matchAll(/(?:测试条件|测量条件|量测条件|test conditions|measurement conditions)\s*:\s*([^;\n。]+)/giu)]
  const method = methods.length === 1 ? methods[0][1].trim() : ''
  const conditions = testConditions.length === 1 ? testConditions[0][1].trim() : ''
  const body = normalized.replace(/(?:测试方法|测量方法|量测方法|测试条件|测量条件|量测条件|measurement method|test method|test conditions|measurement conditions)\s*:[^;\n。]+/giu, '')
  const matches: ResearchMetric[] = []
  const occupied: { start: number; end: number }[] = []
  for (const { name, aliases } of metrics) {
    for (const match of body.matchAll(new RegExp(aliases.source, 'giu'))) {
      const start = match.index
      const end = start + match[0].length
      if (occupied.some(range => start < range.end && end > range.start)) continue
      occupied.push({ start, end })
      const following = body.slice(end)
      const target = values.exec(following)
      const direction = match[0].endsWith('上限') ? '≤' : match[0].endsWith('下限') ? '≥' : ''
      matches.push({
        name, expression: (match[0] + (target?.[0] ?? '')).trim(),
        operator: operatorKey[target?.[1] ?? ''] ?? target?.[1] ?? direction,
        value: target ? Number(target[2]) : null, unit: target ? unitKey(target[3]) : '',
        method, conditions,
      })
    }
  }
  return matches
}

export function materialName(value: string) {
  if (/^(?:inp|磷化铟|リン化インジウム)$/iu.test(value)) return 'InP'
  return value
}

export function processName(value: string) {
  if (/^(?:icp[\s-]*(?:干法)?刻蚀|icp[\s-]*(?:dry[\s-]*)?etch(?:ing)?|感应耦合等离子体刻蚀)$/iu.test(value)) return 'ICP 刻蚀'
  return value
}

const coverageLabels = {
  unavailable: '能力库暂不可核对',
  missing: '本次未找到相关实测',
  conditions: '找到实测线索 · 条件待核',
  comparable: '找到同口径实测',
} as const

export type ResearchCoverage = { status: keyof typeof coverageLabels; label: string; numericTargets: number; comparable: number; matched: number }

function meetsTarget(target: ResearchMetric, measured: number) {
  if (target.value === null) return false
  switch (target.operator) {
    case 'range': return target.upper !== undefined && measured >= target.value && measured <= target.upper
    case '≤': return measured <= target.value
    case '<': return measured < target.value
    case '≥': return measured >= target.value
    case '>': return measured > target.value
    default: return measured === target.value
  }
}

export function checkResearchCoverage(
  topic: { metric: string; material: string; process: string; targets: ResearchMetric[] },
  evidence: KnowledgeReferenceLike[] | null,
): ResearchCoverage {
  let comparable = 0
  let matched = 0
  let measured = false
  const readings: ResearchMetric[] = []
  if (evidence && topic.metric) {
    for (const item of evidence) {
      const text = item.content ?? ''
      const normalized = trendLabelKey(text)
      const material = trendLabelKey(topic.material)
      const process = trendLabelKey(topic.process)
      const materialPresent = normalized.includes(material) || (material === 'inp' && /磷化铟|リン化インジウム/u.test(normalized))
      const processPresent = normalized.includes(process) || (process === 'icp 刻蚀' && /icp[\s-]*(?:干法刻蚀|(?:dry[\s-]*)?etch(?:ing)?)|感应耦合等离子体刻蚀/iu.test(normalized))
      if (!material || !process || !materialPresent || !processPresent) continue
      // Require a measured result marker and a named metric in the same excerpt.
      if (!/实测|测得|测试结果|量测结果|実測|\bmeasured\b|test results/iu.test(text) ||
          /待实测|未实测|尚未实测|无实测|暂无实测|计划实测|未测得|not measured/iu.test(text)) continue
      const candidates = researchMetrics(text).filter(item => item.name === topic.metric)
      if (!candidates.length) continue
      measured = true
      const [reading] = candidates
      if (candidates.length !== 1 || reading.value === null || (reading.operator && reading.operator !== '=')) continue
      const start = normalized.indexOf(trendLabelKey(reading.expression))
      const preceding = normalized.slice(Math.max(0, start - 28), start)
      if (start >= 0 && /(?:实测|测得|测试结果|量测结果|実測|\bmeasured|test results)\s*(?:为|显示|:)?\s*$/iu.test(preceding)) {
        readings.push(reading)
      }
    }
    for (const target of topic.targets) {
      if (target.value === null || !target.method || !target.conditions) continue
      const peers = readings.filter(reading => reading.unit === target.unit &&
        trendLabelKey(reading.method) === trendLabelKey(target.method) &&
        trendLabelKey(reading.conditions) === trendLabelKey(target.conditions))
      if (peers.length) comparable++
      if (peers.some(reading => meetsTarget(target, reading.value!))) matched++
    }
  }
  const status = !evidence || !topic.metric || !topic.material || !topic.process ? 'unavailable'
    : comparable ? 'comparable' : measured ? 'conditions' : 'missing'
  return {
    status, label: coverageLabels[status], comparable, matched,
    numericTargets: topic.targets.filter(target => target.value !== null).length,
  }
}
