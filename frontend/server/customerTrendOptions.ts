import { readFileSync } from 'node:fs'
import { trendLabelKey } from '../src/views/customer-insights/demandTrends'

export type TrendOptions = {
  productCategories: readonly string[]
  applicationCategories: readonly string[]
  productGuidance?: string
  productGroups?: readonly { name: string; hint: string; options?: readonly string[] }[]
}

export function parseTrendOptions(raw: string): TrendOptions {
  const config: unknown = JSON.parse(raw)
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('候选值配置必须为 JSON 对象')
  }
  const { productCategories, applicationCategories } = config as Record<string, unknown>
  function readCategories(key: string, values: unknown): string[] {
    if (!Array.isArray(values) || !values.length || values.some(value =>
      typeof value !== 'string' || !value.trim() || value.trim() !== value)) {
      throw new Error(`${key} 必须为非空字符串数组，候选值不能有首尾空格`)
    }
    const keys = values.map(trendLabelKey)
    if (new Set(keys).size !== keys.length || keys.includes('未分类')) {
      throw new Error(`${key} 中不能有重复候选值或保留名称「未分类」`)
    }
    return values
  }
  const applications = applicationCategories === undefined ? [] : readCategories('applicationCategories', applicationCategories)
  if (Array.isArray(productCategories)) return { productCategories: readCategories('productCategories', productCategories), applicationCategories: applications }
  const spec = productCategories as { guidance?: unknown; options?: unknown } | null
  if (!spec || typeof spec.guidance !== 'string' || !spec.guidance.trim() || !Array.isArray(spec.options) || !spec.options.length) {
    throw new Error('productCategories 必须包含 guidance 和非空 options')
  }
  const productGroups = spec.options.map(group => {
    if (!group || typeof group.hint !== 'string' || !group.hint.trim()) throw new Error('每个产品线都须提供 hint')
    const [name] = readCategories('产品线名称', [group.name])
    if (name.includes(' · ')) throw new Error('产品线名称不能含分类分隔符')
    const options = group.options === undefined ? undefined : readCategories(name, group.options)
    return { name, hint: group.hint as string, options }
  })
  readCategories('产品线', productGroups.map(group => group.name))
  const labels = productGroups.flatMap(({ name, options }) => [name, ...(options ?? []).map(child => `${name} · ${child}`)])
  return { productCategories: readCategories('产品标签', labels), applicationCategories: applications, productGuidance: spec.guidance, productGroups }
}

export function readTrendOptions(): TrendOptions {
  try {
    return parseTrendOptions(readFileSync(new URL('./customerTrendOptions.json', import.meta.url), 'utf8'))
  } catch (cause) {
    throw new Error(`需求分析候选值文件无效：${cause instanceof Error ? cause.message : String(cause)}`, { cause })
  }
}
