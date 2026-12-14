import {
  demandMeasurements, evaluate, hasTerm, metricLabel, normalize,
  type ExtractedProcessDemand, type HistoricalCase, type Measurement, type ProcessComparisonResult, type ProcessKind,
} from './processComparison'

export type DepositionCase = HistoricalCase & {
  method: 'sputter'
  diameter?: number
  carrier?: 'substrate' | 'chip'
}

const materialNames = {
  'a-Si:H': ['氢化非晶硅', 'hydrogenated amorphous silicon'],
  SiO2: ['二氧化硅', 'silicon dioxide'],
  OTS: ['阈值开关薄膜', 'ovonic threshold switch'],
  'n-GaN': ['n型氮化镓', 'n-type GaN', 'n type GaN', 'GaN', '氮化镓'],
  PZT: ['锆钛酸铅', 'lead zirconate titanate'],
  VOx: ['氧化钒', 'vanadium oxide'],
  TiN: ['氮化钛', 'titanium nitride'],
} as const

export function depositionMaterials(demand: string) {
  const text = normalize(demand)
  const materials = Object.entries(materialNames).filter(([material, aliases]) =>
    [material, ...aliases].some(term => hasTerm(text, term)))
  const nTypeMismatch = /(?:[pu][ -]?type|[pu][ -]?型)\s*(?:GaN|氮化镓)|p\s+GaN|\bpGaN\b|非掺杂(?:GaN|氮化镓)|undoped GaN/i.test(text)
  return materials.map(([material]) => material).filter(material => material !== 'n-GaN' || !nTypeMismatch)
}

export function explicitProcess(demand: string): ProcessKind | 'mixed' | undefined {
  const deposition = /成膜|(?<!再)沉积|溅射|蒸镀|\b(?:sputter\w*|(?<!re-)deposition|PVD|CVD|PECVD|LPCVD|MOCVD|(?:PE)?ALD)\b/i.test(demand)
  const etching = /刻蚀|蚀刻|エッチング|\b(?:etch\w*|RIE)\b/i.test(demand)
  return deposition ? etching ? 'mixed' : 'deposition' : etching ? 'etching' : undefined
}

export function requestedProcess(demand: string): ProcessKind | 'mixed' {
  return explicitProcess(demand) ?? (/膜厚|\bfilm thickness\b/i.test(demand) ? 'deposition' : 'etching')
}

const methods = [
  { kind: 'sputter', names: /溅射|\b(?:sputter\w*|PVD)\b/i },
  { kind: 'evaporation', names: /蒸镀|蒸发|\bevaporation\b/i },
  { kind: 'cvd', names: /化学气相沉积|\b(?:CVD|PECVD|LPCVD|MOCVD)\b/i },
  { kind: 'ald', names: /原子层沉积|\b(?:PE)?ALD\b/i },
]

function requestedDiameter(text: string) {
  const inches = /(?<![\d.])(\d+(?:\.\d+)?)\s*(?:[- ]?inch(?:es)?\b|英[寸吋]|吋|["″])/i.exec(text)
  if (inches) {
    const value = Number(inches[1])
    return ({ 2: 50, 3: 75, 4: 100, 5: 125, 6: 150, 8: 200, 12: 300, 18: 450 } as Record<number, number>)[value] ?? value * 25.4
  }
  const explicitDiameter = /(?:直径|[φø∅⌀]|diameter)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*mm\b/i.exec(text)
  const substrateSize = /(?<![\d.])(\d+(?:\.\d+)?)\s*mm\s*(?:晶[圆圓]|基[板片]|wafer|substrate)/i.exec(text)
  const size = explicitDiameter ?? substrateSize
  return size ? Number(size[1]) : undefined
}

function observedMetric(target: Measurement, measured: Measurement[]) {
  return measured.find(metric => metric.id === target.id)
    ?? measured.find(({ id }) => target.id === 'filmThickness' && id === 'filmMeanThickness')
    ?? measured.find(({ id }) => target.id === 'filmUniformity' && id === 'filmWiw')
}

export function compareDepositionDemand(cases: DepositionCase[], demand: string, sourceUnavailable = false, extraction?: ExtractedProcessDemand): ProcessComparisonResult {
  const text = normalize(demand)
  const targets = extraction?.targets ?? demandMeasurements(demand, 'deposition')
  const materials = depositionMaterials(extraction?.material ?? demand)
  const matched = materials.length === 1 ? cases.filter(item => item.material === materials[0]) : []
  if (!matched.length) {
    const message = materials.length > 1 ? '检测到多个膜材料，请一次输入一种材料的要求。'
      : sourceUnavailable ? '当前可访问的知识库里没有找到此材料已核对版本的实测资料。'
      : '未找到同材料的成膜实测。可以试试 SiO₂、a-Si:H、OTS、n-GaN、PZT、VOx 或 TiN。'
    return { process: 'deposition', cases: [], targets, message }
  }

  const diameter = requestedDiameter(text)
  const requestedMethods = methods.filter(method => method.names.test(text)).map(method => method.kind)
  const requestedModel = /\b(?:ULDiS[ -]?\d+[a-z]*|SME[ -]?\d+|SEGul|ENTRON(?:[ -]?[a-z]+)?|CC[ -]?\d+|SIH[ -]?\d+[a-z]*)\b/gi
  const modelKey = (value: string) => value.replace(/[^a-z0-9]/gi, '').toLowerCase()
  const modelKeys = [...text.matchAll(requestedModel)].map(match => modelKey(match[0]))
  const carrier = /裸片|\b(?:chip|die)\b/i.test(text) ? 'chip' : /晶[圆圓]|\bwafer\b/i.test(text) ? 'substrate' : undefined
  const results = matched.map(item => {
    const size = diameter === undefined || item.diameter === undefined ? 'unknown'
      : diameter === item.diameter ? 'match' : 'different'
    const methodMatch = requestedMethods.length === 1 && requestedMethods.includes(item.method)
    const modelMatch = modelKeys.length === 1 && modelKeys.includes(modelKey(item.model))
    const carrierMatches = !!carrier && item.carrier === carrier
    const specifiesExtraCondition = /基板材料|衬底|底电极|边缘排除|\bedge exclusion\b|沉积温度|成膜温度|\d+\s*°\s*c\b/i.test(text)
    const contextIssue = (diameter !== undefined && size !== 'match') || (requestedMethods.length > 0 && !methodMatch)
      || (modelKeys.length > 0 && !modelMatch) || (!!carrier && !carrierMatches) || specifiesExtraCondition
    const rows = (targets.length ? targets : item.measurements).map((target, index) => {
      const observed = targets.length ? observedMetric(target, item.measurements) : target
      return {
        id: `${target.id}:${index}`, label: metricLabel(target.id),
        target: targets.length ? target.quote : '', observed: observed?.quote || '',
        judgment: targets.length ? evaluate(target, observed, contextIssue) : { label: '待补充目标', tone: 'neutral' as const },
      }
    })
    return {
      item, rows, size, contextIssue,
      rank: (modelMatch ? 4 : 0) + (methodMatch ? 2 : 0) + (size === 'match' ? 1 : 0) + (carrierMatches ? 1 : 0),
    }
  }).sort((a, b) => b.rank - a.rank)

  const message = targets.length ? '' : '已找到同材料案例。补充指标和阈值，例如「平均膜厚 20–30 nm」，即可逐项比对。'
  return { process: 'deposition', cases: results, targets, message }
}
