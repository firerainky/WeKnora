import type { KnowledgeReferenceLike } from '../src/utils/referenceSources'
import {
  compareEtchingDemand, etchingModels, evaluate, hasComparableEtchingValue, metricLabel, normalize, readEtchingCaseDocument,
  readEtchingMeasurementStatement, type EtchingFollowUp, type ExtractedProcessDemand, type HistoricalCase, type ProcessComparisonResult,
} from '../src/views/customer-insights/processComparison'

type SourceID = { chunkId: string; knowledgeId: string; knowledgeBaseId: string }
export type EtchingSourceChunk = KnowledgeReferenceLike & { is_enabled?: boolean; content_revision?: number }
type ReadChunk = (id: SourceID) => Promise<EtchingSourceChunk | undefined>

const maxQueries = 4
const matchCount = 6
const measurementMarker = /(?:实测(?:结果)?|测得)\s*[:：]?\s*/u
const prospective = /客户要求|目标|预计|预期|推荐|模拟|仿真|建议|要求|假设|\b(?:target|requirement|simulated|expected)\b/iu
const scopeText = (text: string) => normalize(text).toLowerCase().replace(/英[寸吋]|吋|inches?/g, 'inch').replace(/\s+/g, '')
const sizePattern = /\d+(?:\.\d+)?(?:\s*[-~]\s*\d+(?:\.\d+)?)?\s*(?:英[寸吋]|inch(?:es)?|吋)/giu
const sizes = (text: string) => [...normalize(text).matchAll(sizePattern)].map(match => scopeText(match[0]))
const extraCondition = /基板|衬底|基材|图形|压力|偏压|温度|功率|气体|流量|掩膜|边缘排除|测点|recipe|substrate|pressure|temperature|power|mask/iu
const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function measuredCases(text: string, material: string): HistoricalCase[] {
  if (/^### 历史实测\s*$/m.test(text)) {
    try { return readEtchingCaseDocument(text) } catch { return [] }
  }
  const escapedMaterial = escapePattern(normalize(material))
  const prefix = new RegExp(`^(?:[-*]\\s+)?(?:\\d+(?:\\.\\d+)?\\s*(?:英[寸吋]|inch(?:es)?|吋)\\s*)?${escapedMaterial}\\s*(?:晶[圆圓]|裸片|wafer|chip|die)?\\s*(?:刻蚀|蚀刻|etch(?:ing)?)(?=$|[^a-z])`, 'iu')
  return text.split('\n').flatMap((raw, index) => {
    const line = raw.trim()
    const marker = measurementMarker.exec(line)
    if (!marker || marker.index > 180 || line.length > 450 || prospective.test(line)) return []
    const context = normalize(line.slice(0, marker.index).trim())
    const values = line.slice(marker.index + marker[0].length)
    const start = prefix.exec(context)
    // A single statement must identify the case. Multiple conditions or alternative
    // samples cannot be paired with one value by the search rank.
    if (!start || /[:：;；。/]|对比|分别|不同|或者|或|\band\b|\bor\b/iu.test(context.slice(start[0].length))) return []
    if (/[<>≤≥]|以上|以下|左右|约为|近似|\b(?:about|approx)\b/iu.test(values) || sizes(values).length) return []
    const measurement = readEtchingMeasurementStatement(values)
    if (!measurement) return []
    const models = [...new Set(etchingModels(context).map(model => model.toLowerCase()))]
    if (models.length > 1) return []
    const wafer = /晶[圆圓]|\bwafer\b/iu.test(context)
    const chip = /裸片|\b(?:chip|die)\b/iu.test(context)
    if (wafer && chip) return []
    const carrier = wafer ? '样品类型 Wafer' : chip ? '样品类型 Chip' : ''
    return [{ id: String(index), material, materialLabel: material, model: models[0] ?? '', application: '',
      configuration: [context, carrier].filter(Boolean).join(' · '),
      measurements: [{ ...measurement, quote: line }],
      historicalRequirements: '', pictures: [] }]
  })
}

export async function findEtchingFollowUp(
  result: ProcessComparisonResult, demand: string, extraction: ExtractedProcessDemand | undefined, libraryId: string,
  search: (query: string, matchCount: number) => Promise<KnowledgeReferenceLike[]>, readChunk: ReadChunk,
): Promise<EtchingFollowUp[] | undefined> {
  const material = extraction?.material ?? result.cases[0]?.item.material
  if (!material || /检测到多个材料/.test(result.message)) return
  const conditions = [...(extraction?.conditions ?? [])]
  for (const clause of demand.split(/[，,；;。\n]+/u).map(value => value.trim())) {
    if (extraCondition.test(clause) && !conditions.some(condition => clause.includes(condition) && extraCondition.test(condition))) {
      conditions.push(clause)
    }
  }
  const requestedSizes = [...new Set(sizes(demand))]
  if (requestedSizes.length > 1) return
  const [size] = requestedSizes
  const hasConditions = (item: HistoricalCase, quote: string) => conditions.every(condition => {
    const scope = scopeText(`${item.configuration} ${item.model} ${quote}`)
    const expected = scopeText(condition)
    const start = /^[a-z0-9]/u.test(expected) ? '(?<![a-z0-9])' : ''
    const end = /[a-z0-9]$/u.test(expected) ? '(?![a-z0-9])' : ''
    if (new RegExp(`${start}${escapePattern(expected)}${end}`, 'u').test(scope)) return true
    const combined = /^(\d+(?:\.\d+)?inch)(晶[圆圓]|wafer|裸片|chip|die)$/u.exec(expected)
    if (!combined) return false
    const carrier = /裸片|chip|die/u.test(combined[2]) ? 'chip' : 'wafer'
    return sizes(item.configuration).includes(combined[1]) && scope.includes(`样品类型${carrier}`)
  })
  const gaps = result.targets.flatMap((target, targetIndex) => {
    if (!hasComparableEtchingValue(target, target)) return []
    const covered = result.cases.some(({ item, contextIssue }) => {
      const values = item.measurements.filter(metric => metric.id === target.id)
      return !contextIssue && values.length === 1 && hasConditions(item, values[0].quote)
        && hasComparableEtchingValue(target, values[0])
    })
    return covered ? [] : [{ target, targetIndex }]
  })
  if (!gaps.length) return
  const chunks = new Map<string, Promise<EtchingSourceChunk | undefined>>()
  return Promise.all(gaps.map(async ({ target, targetIndex }, index): Promise<EtchingFollowUp> => {
    if (index >= maxQueries) return { targetIndex, status: 'not_searched', evidence: [] }
    const query = [material, '刻蚀 实测', metricLabel(target.id), target.ratio, size, ...etchingModels(demand), ...conditions]
      .filter(Boolean).join(' ').slice(0, 600)
    try {
      const refs = await search(query, matchCount)
      const unique = new Map<string, { ref: KnowledgeReferenceLike; id: SourceID }>()
      for (const ref of refs.slice(0, matchCount)) {
        if (!ref?.id || !ref.knowledge_id || ref.knowledge_base_id !== libraryId || ref.chunk_type !== 'text') continue
        unique.set(ref.id, { ref, id: { chunkId: ref.id, knowledgeId: ref.knowledge_id, knowledgeBaseId: libraryId } })
      }
      const checked = await Promise.allSettled([...unique.values()].map(async ({ ref, id }) => {
        if (!chunks.has(id.chunkId)) chunks.set(id.chunkId, readChunk(id))
        const chunk = await chunks.get(id.chunkId)
        const revision = chunk?.content_revision
        if (!chunk?.content || chunk.knowledge_id !== id.knowledgeId || typeof revision !== 'number' || !Number.isInteger(revision)) return []
        const matched = compareEtchingDemand(measuredCases(chunk.content, material), demand,
          { quote: demand, material, conditions, targets: [target] })
        return matched.cases.flatMap(({ item, contextIssue }): EtchingFollowUp['evidence'] => {
          const values = item.measurements.filter(metric => metric.id === target.id)
          if (contextIssue || values.length !== 1) return []
          const foundSizes = [...new Set(sizes(item.configuration))]
          if (size && (foundSizes.length !== 1 || foundSizes[0] !== size)) return []
          const [actual] = values
          if (prospective.test(actual.quote) || !hasConditions(item, actual.quote) || !hasComparableEtchingValue(target, actual)) return []
          return [{ quote: actual.quote, conditions: measurementMarker.test(actual.quote) ? undefined : item.configuration.slice(0, 500),
            judgment: evaluate(target, actual, false), revision,
            source: { ...id, title: ref.knowledge_title, fileName: ref.knowledge_filename, chunkType: 'text',
              content: actual.quote, anchorText: actual.quote, locators: chunk.source_locators } }]
        })
      }))
      const evidence = checked.flatMap(item => item.status === 'fulfilled' ? item.value : [])
      const distinct = evidence.filter((item, i) => evidence.findIndex(other =>
        other.source.knowledgeId === item.source.knowledgeId && other.quote === item.quote) === i).slice(0, 3)
      return { targetIndex, status: checked.some(item => item.status === 'rejected') ? 'unavailable' : 'checked', evidence: distinct }
    } catch {
      return { targetIndex, status: 'unavailable', evidence: [] }
    }
  }))
}
