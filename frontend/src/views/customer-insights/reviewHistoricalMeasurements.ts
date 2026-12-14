import { explicitProcess, requestedProcess } from './depositionComparison'
import { measurements, normalize, type ProcessComparisonResult, type ProcessKind } from './processComparison'

type ProcessDemand = { process: ProcessKind; demand: string }
type ComparisonSource = { libraryId: string; knowledgeId: string }
export type ReviewHistoricalEntry = { process: ProcessKind } & (
  | (ComparisonSource & { result: ProcessComparisonResult; error?: never })
  | { result?: never; error: string }
)
export type ReviewHistoricalMeasurements = { entries: ReviewHistoricalEntry[]; ambiguous: boolean; method?: 'model' | 'rules' }

export function reviewProcessDemands(demand: string): { groups: ProcessDemand[]; ambiguous: boolean } {
  const text = normalize(demand)
  const process = requestedProcess(text)
  if (process !== 'mixed') {
    const indicated = process === 'deposition' || explicitProcess(text) || /选择比|侧壁|停止层损失|\bselectivity\b/i.test(text)
    return { groups: indicated ? [{ process, demand }] : [], ambiguous: false }
  }

  const groups: ProcessDemand[] = []
  let active: ProcessDemand | undefined
  let ambiguous = false
  for (const clause of demand.split(/[，,；;。\n]+|然后|接着|再进行|再做/u).map(part => part.trim()).filter(Boolean)) {
    const process = explicitProcess(normalize(clause))
    if (process === 'mixed') {
      active = undefined
      ambiguous = true
    } else if (process && process !== active?.process) {
      active = { process, demand: clause }
      groups.push(active)
    } else if (active) {
      active.demand += '\n' + clause
    } else if (measurements(clause, 'etching').length || measurements(clause, 'deposition').length) {
      ambiguous = true
    }
  }
  return { groups, ambiguous }
}

export function findHistoricalTarget(
  entries: ReviewHistoricalEntry[], requirement: { label: string; quote: string; context?: { process?: string } | null },
) {
  const kind = explicitProcess(normalize(requirement.context?.process ?? ''))
  const matches = entries.flatMap(({ process, result }, group) => {
    if (!result || (kind && kind !== process)) return []
    const named = new Set(measurements(requirement.label, process).map(metric => metric.id))
    const parsed = measurements(requirement.quote, process)
      .filter(metric => named.size ? named.has(metric.id) : true)
    if (parsed.length !== 1) return []
    const [metric] = parsed
    return result.targets.flatMap((target, index) => target.id === metric.id && target.value &&
      (target.value === metric.value || normalize(target.quote) === normalize(metric.quote))
      && (target.ratio ?? '').toLowerCase() === (metric.ratio ?? '').toLowerCase()
      && normalize(target.quote).includes(normalize(metric.quote))
      ? [{ group, index }] : [])
  })
  if (matches.length === 1) return matches[0]
}
