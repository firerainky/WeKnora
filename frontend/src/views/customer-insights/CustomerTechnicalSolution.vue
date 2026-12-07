<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { KnowledgeReferenceLike } from '@/utils/referenceSources'
import type { ArchivedCompany } from './customerArchive'
import type { Evidence } from './customerBrief'
import { prepareSolution, solutionSearchQuery, solutionTopics, type CustomerSolution, type SolutionReference } from './customerSolution'
import { useCustomerSolution } from './customerSolutionGenerator'
import type { SalesReport } from './salesReports'
import type { SemiconLead } from './semiconLeads'

const props = defineProps<{
  company: ArchivedCompany
  searchCapabilities: (query: string) => Promise<Evidence>
  sourcesLoading: boolean
}>()
const emit = defineEmits<{
  customerSource: [row: SalesReport | SemiconLead]
  capabilitySource: [item: KnowledgeReferenceLike]
}>()

const topics = computed(() => solutionTopics(props.company))
const topicKey = ref('')
const selectedTopic = computed(() => topics.value.find(topic => topic.key === topicKey.value) ?? topics.value[0])
const draft = ref<CustomerSolution>()
const references = ref<SolutionReference[]>([])
const status = ref('')
const error = ref('')
const searchNotice = ref('')
const generateSolution = useCustomerSolution()
let request: AbortController | undefined

const candidateComparisons = computed(() => (draft.value?.candidates ?? []).map(candidate => {
  const comparisons = new Map(candidate.comparisons?.map(item => [item.requirement, item]))
  const rows = (draft.value?.requirements ?? []).map((requirement, index) => ({
    requirement,
    comparison: comparisons.get(index + 1),
  }))
  return { ...candidate, rows }
}))

const citedMaterials = computed(() => {
  const sources = new Map<number, Set<string>>()
  for (const candidate of draft.value?.candidates ?? []) {
    const add = (id: number, reason: string) => {
      const reasons = sources.get(id) ?? new Set<string>()
      reasons.add(reason)
      sources.set(id, reasons)
    }
    add(candidate.source_id, `${candidate.model} 的适用范围`)
    for (const comparison of candidate.comparisons ?? []) {
      const label = draft.value?.requirements?.[comparison.requirement - 1]?.label
      if (label) add(comparison.source_id, `${candidate.model} · ${label}`)
    }
  }
  return [...sources].map(([id, reasons]) => ({ id, reasons: [...reasons].join('、') }))
})

function referenceName(id: number) {
  const reference = references.value[id - 1]
  if (!reference) return '查看出处'
  if (reference.kind === 'capability') return reference.item.knowledge_filename || reference.item.knowledge_title || '查看能力资料'
  return `${reference.kind === 'lead' ? '展会线索' : '营业报告'} · ${reference.row.sheet} 第 ${reference.row.row} 行`
}

function openSource(id: number) {
  const reference = references.value[id - 1]
  if (!reference) return
  if (reference.kind === 'capability') emit('capabilitySource', reference.item)
  else emit('customerSource', reference.row)
}

function clearDraft() {
  request?.abort()
  request = undefined
  draft.value = undefined
  references.value = []
  status.value = ''
  error.value = ''
  searchNotice.value = ''
}
watch(selectedTopic, clearDraft)
onBeforeUnmount(clearDraft)

async function buildDraft() {
  const topic = selectedTopic.value
  if (!topic || request || props.sourcesLoading) return
  clearDraft()
  const controller = new AbortController()
  request = controller
  status.value = '正在检索设备工艺能力库…'
  try {
    const capabilities = await props.searchCapabilities(solutionSearchQuery(topic))
    if (controller.signal.aborted) return
    searchNotice.value = capabilities.message
    const prepared = prepareSolution(props.company.name, topic, capabilities.items)
    status.value = '正在核对客户原文与设备资料…'
    const result = await generateSolution(prepared.request, controller.signal)
    if (controller.signal.aborted) return
    references.value = prepared.references
    draft.value = result
  } catch (failure) {
    if (controller.signal.aborted) return
    const message = (failure as { message?: unknown })?.message
    error.value = typeof message === 'string' && /[\u4e00-\u9fff]/.test(message) ? message : '技术方案生成失败，请重试。'
  } finally {
    if (request === controller) {
      request = undefined
      status.value = ''
    }
  }
}
</script>

<template>
  <div class="solution-page">
    <section class="solution-card solution-input">
      <div v-if="selectedTopic" class="solution-controls">
        <label>
          <span>选择需求</span>
          <select :value="selectedTopic.key" @change="topicKey = ($event.target as HTMLSelectElement).value">
            <option v-for="topic in topics" :key="topic.key" :value="topic.key">{{ topic.title }}</option>
          </select>
        </label>
        <t-button theme="primary" :loading="!!status" :disabled="sourcesLoading" @click="buildDraft">
          {{ draft ? '重新生成方案' : '检索并生成方案' }}
        </t-button>
      </div>
      <p v-else class="muted">该客户档案中暂无可分析的线索或营业报告原文。</p>
      <p v-if="status" class="muted" role="status">{{ status }}</p>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <p v-if="searchNotice && draft" class="muted">设备工艺能力库 · {{ searchNotice }}</p>
    </section>

    <template v-if="draft">
      <section class="solution-card">
        <h2>需求分析</h2>
        <p v-if="!draft.requirements?.length" class="muted">客户原文中暂无可确认的要求。</p>
        <dl v-else class="requirements">
          <div v-for="(item, index) in draft.requirements" :key="index">
            <dt>{{ item.label }}</dt>
            <dd class="quote">{{ item.quote }}</dd>
            <dd><button type="button" class="source-link" @click="openSource(item.source_id)">{{ referenceName(item.source_id) }}</button></dd>
          </div>
        </dl>
      </section>

      <section class="solution-card">
        <h2>设备候选与规格对照</h2>
        <p v-if="!draft.candidates?.length" class="muted">待确认 · 暂无直接资料支持推荐具体型号。</p>
        <article v-for="candidate in candidateComparisons" :key="candidate.model" class="candidate">
          <h3>{{ candidate.model }}</h3>
          <p class="quote">{{ candidate.quote }}</p>
          <button type="button" class="source-link" @click="openSource(candidate.source_id)">{{ referenceName(candidate.source_id) }}</button>
          <div v-if="candidate.rows.length" class="comparison-table" tabindex="0" role="region" :aria-label="`${candidate.model} 规格对照`">
            <table>
              <thead><tr><th scope="col">客户要求</th><th scope="col">设备能力与出处</th><th scope="col">初步判断</th></tr></thead>
              <tbody>
                <tr v-for="({ requirement, comparison }, index) in candidate.rows" :key="index">
                  <th scope="row">{{ requirement.label }}<p class="quote requirement-quote">{{ requirement.quote }}</p></th>
                  <template v-if="comparison">
                    <td>
                      <p class="quote">{{ comparison.quote }}</p>
                      <button type="button" class="source-link" @click="openSource(comparison.source_id)">{{ referenceName(comparison.source_id) }}</button>
                    </td>
                    <td>{{ comparison.assessment }}</td>
                  </template>
                  <template v-else><td class="muted">暂无可比资料</td><td>待技术确认</td></template>
                </tr>
              </tbody>
            </table>
          </div>
        </article>
      </section>

      <div class="solution-columns">
        <section class="solution-card">
          <h2>方案初稿</h2>
          <ol v-if="draft.steps?.length">
            <li v-for="(step, index) in draft.steps" :key="index">{{ step }}</li>
          </ol>
          <p v-else class="muted">待补充验证安排。</p>
          <h3>优先下一步</h3>
          <p>{{ draft.next_action }}</p>
        </section>
        <section class="solution-card">
          <h2>待确认问题</h2>
          <ul v-if="draft.questions?.length">
            <li v-for="(question, index) in draft.questions" :key="index">{{ question }}</li>
          </ul>
          <p v-else class="muted">当前草稿未列出待确认问题。</p>
        </section>
      </div>

      <section class="solution-card">
        <h2>推荐资料</h2>
        <p v-if="!citedMaterials.length" class="muted">当前方案暂无可引用的设备资料。</p>
        <ul v-else class="materials">
          <li v-for="material in citedMaterials" :key="material.id">
            <button type="button" class="source-link" @click="openSource(material.id)">{{ referenceName(material.id) }}</button>
            <span class="muted">{{ material.reasons }}</span>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>

<style scoped>
.solution-page, .solution-columns { display: grid; gap: 14px; }
.solution-columns { grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); }
.solution-card { min-width: 0; padding: clamp(14px, 2vw, 24px); border: 1px solid var(--border); border-radius: 16px; background: var(--surface); overflow-wrap: anywhere; }
.solution-input { border-top: 3px solid var(--teal); }
.solution-controls { display: flex; gap: 12px; flex-wrap: wrap; align-items: end; }
.solution-controls label { display: grid; gap: 6px; min-width: 0; flex: 1 1 300px; font-weight: 600; }
select { width: 100%; border: 1px solid var(--border); border-radius: 8px; padding: 8px; color: var(--ink); background: var(--surface); font: inherit; font-weight: 400; }
h2 { margin: 0 0 12px; font-size: 20px; }
h3 { margin: 0 0 6px; font-size: 16px; }
p { margin: 8px 0 0; }
.muted { color: var(--muted); }
.error { color: var(--td-error-color); }
.requirements { display: grid; gap: 12px; margin: 0; }
.requirements > div, .candidate, .materials li { border-top: 1px solid var(--border); padding: 12px 0; }
.requirements > div:last-child, .materials li:last-child { padding-bottom: 0; }
dt { font-weight: 600; }
dd { margin: 4px 0 0; }
.quote { white-space: pre-wrap; color: var(--muted); }
.source-link { border: 0; padding: 0; background: transparent; color: var(--teal); font: inherit; text-align: left; cursor: pointer; overflow-wrap: anywhere; }
.source-link:hover, .source-link:focus-visible { text-decoration: underline; }
.comparison-table { overflow-x: auto; margin-top: 14px; }
table { border-collapse: collapse; width: 100%; min-width: 480px; }
th, td { padding: 10px 12px; border-bottom: 1px solid var(--border); vertical-align: top; text-align: left; }
thead { background: var(--td-bg-color-secondarycontainer); }
td p { margin-top: 0; }
.requirement-quote { font-weight: 400; }
ol, ul { margin: 0 0 14px; padding-inline-start: 1.4em; }
li + li { margin-top: 6px; }
.materials { list-style: none; padding: 0; margin: 0; }
.materials span { display: block; margin-top: 4px; }
</style>
