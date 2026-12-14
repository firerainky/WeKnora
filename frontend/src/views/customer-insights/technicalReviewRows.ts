import type { ReferenceSourceTarget } from '@/utils/referenceSources'
import { reviewContextIssue, reviewJudgment, type ReviewRequirement } from './customerTechnicalReview'
import { measurements, metricLabel, type CaseSource, type ComparisonRow, type ProcessKind } from './processComparison'
import { findHistoricalTarget, type ReviewHistoricalEntry } from './reviewHistoricalMeasurements'

type ReviewReading = {
  value: string
  quote: string
  caseName: string
  conditions?: string
  judgment: ComparisonRow['judgment']
  document?: Pick<CaseSource, 'knowledgeId' | 'libraryId'> & { page?: number; reference?: string }
  excerpt?: ReferenceSourceTarget
}
type ResultRow = {
  key: string
  label: string
  target: string
  quote: string
  requirements: ReviewRequirement[]
  readings: ReviewReading[]
  material?: string
  process?: ProcessKind
  judgment: ComparisonRow['judgment']
}

function readingValue(quote: string, process: ProcessKind, metric?: string) {
  const parsed = measurements(quote, process).filter(value => !metric || value.id === metric)
  return parsed.length === 1 ? parsed[0].value : ''
}

function summarizeJudgment(readings: ReviewReading[], model: ReviewRequirement | undefined): ComparisonRow['judgment'] {
  const [first] = readings
  if (first) {
    if (readings.some(({ judgment }) => judgment.label !== first.judgment.label)) {
      return { label: '实测结论不一', tone: 'neutral' }
    }
    return first.judgment
  }
  const label = model ? reviewJudgment(model) : '缺资料'
  if (label === '已有达标证据') return { label: '数值满足', tone: 'positive' }
  if (label === '现有实测未达标') return { label: '数值未满足', tone: 'warning' }
  return { label: label === '缺资料' ? '缺实测' : '待核对', tone: 'neutral' }
}

export function buildTechnicalReviewRows(entries: ReviewHistoricalEntry[], requirements: ReviewRequirement[]): ResultRow[] {
  const matches = requirements.map(requirement => ({ requirement, target: findHistoricalTarget(entries, requirement) }))
  const historical = entries.flatMap((entry, group): ResultRow[] => {
    if (!entry.result) return []
    const { process, result, knowledgeId, libraryId } = entry
    return result.targets.map((target, index) => {
      const model = matches.flatMap(match => match.target?.group === group && match.target.index === index ? [match.requirement] : [])
      const readings = result.cases.flatMap(({ item, rows }): ReviewReading[] => {
        const row = rows[index]
        if (!row?.observed) return []
        return [{
          value: readingValue(row.observed, process, target.id) || readingValue(row.observed, process) || row.observed,
          quote: row.observed,
          caseName: [item.materialLabel, item.model].filter(Boolean).join(' · '),
          conditions: [item.application, item.configuration].filter(Boolean).join(' · '),
          judgment: row.judgment,
          document: item.source ?? (knowledgeId ? { knowledgeId, libraryId } : undefined),
        }]
      })
      for (const { quote, conditions, judgment, source: excerpt } of result.followUp?.find(item => item.targetIndex === index)?.evidence ?? []) {
        readings.push({ value: readingValue(quote, process, target.id), quote, conditions, judgment, excerpt, caseName: '' })
      }
      return {
        key: `historical:${group}:${index}`, label: model[0]?.label || metricLabel(target.id),
        target: [target.ratio, target.value].filter(Boolean).join(' ') || target.quote,
        quote: target.quote, requirements: model, readings, process, material: result.requirement?.material ?? result.cases[0]?.item.material,
        judgment: summarizeJudgment(readings, model[0]),
      }
    })
  })
  return [...historical, ...matches.flatMap(({ requirement, target }, index): ResultRow[] => {
    if (target) return []
    const { label, quote, evidence } = requirement
    return [{
      key: `requirement:${index}`, label, quote,
      target: evidence?.comparison?.target || readingValue(quote, 'etching') || readingValue(quote, 'deposition') || quote,
      material: requirement.context?.material,
      requirements: [requirement], readings: [], judgment: summarizeJudgment([], requirement),
    }]
  })]
}

export function reviewEvidenceCondition(requirement: ReviewRequirement) {
  return [reviewContextIssue(requirement), requirement.evidence?.conditions].filter(Boolean).join(' · ')
}
