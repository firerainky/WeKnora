import { createHash } from 'node:crypto'
import { conciseDemandGuidance, demandRules, demandSchemaItem } from '../src/views/customer-insights/customerDemands'
import type { ArchivedCompany, ArchiveActivity } from '../src/views/customer-insights/customerArchive'
import type { InsightCompany } from '../src/views/customer-insights/salesReports'

const profilePrompt = `${demandRules}
${conciseDemandGuidance}
为客户档案同时整理需求和活动。最终只返回一个完整 JSON：{"demands":[${demandSchemaItem}],"activities":[{"source_id":"L1","title":"简短事件标题","summary":"一两句客观事实"}]}。
需求按上述口径保留 source_ids。活动必须覆盖每条来源记录，每条仅对应一个 source_id。如记录内容只有产品分类，用中性文字说明登记了线索。线索仍是展会线索，营业报告仍是一份报告。不要补日期，不要把计划写成活动结果，不要把另一条来源的事实写进这条活动。用简体中文，保留机型和技术标识。引用编号原样复制。无需 Markdown。`

export function digest(value: string | Buffer) {
  return createHash('sha256').update(value).digest('hex')
}

export function prepareCompany(company: InsightCompany) {
  const rows = [
    ...company.leads.map(({ id, sheet, row, ...data }) => ({ id, content: { kind: 'lead', ...data } })),
    ...company.reports.map(({ id, documentId, sheet, row, ...data }) => ({ id, content: { kind: 'report', ...data } })),
  ].map(row => ({ ...row, normalized: JSON.stringify(row.content) }))
    .sort((a, b) => a.normalized < b.normalized ? -1 : a.normalized > b.normalized ? 1 : 0)
  let leads = 0
  let reports = 0
  const records = rows.map(({ content }) => ({
    ...content, id: content.kind === 'lead' ? `L${++leads}` : `R${++reports}`,
  }))
  const mapping = new Map(records.map((record, index) => [record.id, rows[index].id]))
  const input = JSON.stringify({ company: company.name, records })
  return { mapping, records, inputVersion: digest(JSON.stringify([profilePrompt, input])), query: `${profilePrompt}\n\n${input}` }
}

export function validateProfile(output: string, input: ReturnType<typeof prepareCompany>) {
  const raw = output.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')
  const result: Pick<ArchivedCompany, 'demands' | 'activities'> = JSON.parse(raw)
  if (!Array.isArray(result?.demands) || result.demands.length > 12 || !Array.isArray(result.activities)) {
    throw new Error('模型未返回有效的需求和时间线')
  }
  const text = (value: unknown, limit: number) => typeof value === 'string' && value.length <= limit
  const activities = new Map<string, ArchiveActivity>()
  for (const activity of result.activities) {
    if (!activity || !input.mapping.has(activity.source_id) || activities.has(activity.source_id) ||
      !text(activity.title, 140) || !activity.title.trim() || !text(activity.summary, 1000) || !activity.summary.trim()) {
      throw new Error('时间线包含无效或重复的原文引用')
    }
    activities.set(activity.source_id, { source_id: activity.source_id, title: activity.title.trim(), summary: activity.summary.trim() })
  }
  if (activities.size !== input.mapping.size) throw new Error('时间线缺少部分来源记录')
  const demands = result.demands.map(item => {
    if (!item || !text(item.title, 140) || !item.title.trim() || !Array.isArray(item.conditions) ||
      item.conditions.length > 12 || !item.conditions.every(value => text(value, 240)) ||
      !text(item.question ?? '', 350) || !text(item.progress ?? '', 500) || !Array.isArray(item.source_ids) ||
      !item.source_ids.length || !item.source_ids.every(id => input.mapping.has(id))) {
      throw new Error('需求包含无效字段或原文引用')
    }
    const source_ids: string[] = [...new Set<string>(item.source_ids)]
    return {
      title: item.title.trim(), conditions: item.conditions.map(value => value.trim()).filter(Boolean), question: (item.question ?? '').trim(),
      progress: source_ids.some(id => id.startsWith('R')) ? (item.progress ?? '').trim() : '',
      source_ids,
    }
  })
  return { demands, activities: [...activities.values()] }
}

export function publishCompany(company: InsightCompany, input: ReturnType<typeof prepareCompany>,
  generated: ReturnType<typeof validateProfile>): ArchivedCompany {
  return {
    ...company, inputVersion: input.inputVersion,
    demands: generated.demands.map(demand => ({ ...demand, source_ids: demand.source_ids.map(id => input.mapping.get(id)!) })),
    activities: generated.activities.map(activity => ({ ...activity, source_id: input.mapping.get(activity.source_id)! })),
  }
}
