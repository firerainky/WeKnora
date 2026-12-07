<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { previewKnowledgeFile } from '@/api/knowledge-base'
import type { KnowledgeReferenceLike } from '@/utils/referenceSources'
import type { ArchivedCompany } from './customerArchive'
import type { Evidence } from './customerBrief'
import { visibleDemandConditions } from './customerDemands'
import EtchingWorkbookReview from './EtchingWorkbookReview.vue'
import { isEtchingWorkbook, readEtchingWorkbookReview, type EtchingWorkbookCase, type EtchingWorkbookSource } from './etchingWorkbookReview'
import {
  prepareReview, reviewBlocker, reviewContextFields, reviewContextIssue, reviewDemandText, reviewJudgment, reviewSearchQuery, reviewSourceExcerpt, reviewTopics,
  type ManualRequirement, type ReviewReference, type TechnicalReview,
} from './customerTechnicalReview'
import { useTechnicalReview } from './customerTechnicalReviewGenerator'
import {
  finishTechnicalReview, listTechnicalReviews, readTechnicalReview, reviewHistoryLabels, startTechnicalReview,
  type ReviewArchiveSource, type ReviewHistoryOutcome, type ReviewHistoryRecord, type ReviewHistorySummary,
} from './technicalReviewHistory'
import type { SalesReport } from './salesReports'
import type { SemiconLead } from './semiconLeads'

const props = defineProps<{
  company?: ArchivedCompany
  searchCapabilities: (query: string) => Promise<Evidence>
  sourcesLoading: boolean
}>()
const emit = defineEmits<{
  customerSource: [row: SalesReport | SemiconLead, archiveSource?: ReviewArchiveSource]
  capabilitySource: [item: KnowledgeReferenceLike]
  workbookSource: [item: EtchingWorkbookSource]
}>()

const topics = computed(() => props.company ? reviewTopics(props.company) : [])
const topicKey = ref('')
const selectedTopic = computed(() =>
  topics.value.find(topic => topic.key === topicKey.value) ??
  topics.value.find(topic => !reviewBlocker(topic)) ?? topics.value[0],
)
const selectedConditions = computed(() => selectedTopic.value ? visibleDemandConditions(selectedTopic.value) : [])
const selectedSources = computed(() => selectedTopic.value?.records.map(record => ({
  id: record.id,
  label: `${record.kind === 'lead' ? '展会线索' : '营业报告'} · ${record.source.sheet} 第 ${record.source.row} 行`,
  excerpt: reviewSourceExcerpt(record),
  row: record.source,
})) ?? [])
const manualKind = ref<ManualRequirement['kind']>('unrecorded')
const manualCompany = ref('')
const manualText = ref('')
const reviewInput = computed(() => props.company ? selectedTopic.value : {
  kind: manualKind.value, company: manualCompany.value.trim(), text: manualText.value.trim(),
})
const blocker = computed(() => {
  const input = reviewInput.value
  return input && ('records' in input || input.text) ? reviewBlocker(input) : ''
})
const ready = computed(() => !!reviewInput.value && !blocker.value && (!!props.company || !!manualText.value.trim()))
const latest = ref<ReviewHistoryOutcome>()
const workbookBlob = ref<Blob>()
const status = ref('')
const error = ref('')
const history = ref<ReviewHistorySummary[]>([])
const historyMore = ref(false)
const historyLoading = ref(false)
const historyError = ref('')
const detailLoading = ref(false)
const detail = ref<ReviewHistoryRecord>()
const detailHeading = ref<HTMLElement>()
const previewError = ref('')
const unsaved = ref<{ id: string; outcome: ReviewHistoryOutcome }[]>([])
const saving = ref(false)
const generateReview = useTechnicalReview()
let request: AbortController | undefined
let historyVersion = 0
let disposed = false

const shownOutcome = computed(() => detail.value ? detail.value.outcome : latest.value)
const modelOutcome = computed(() => {
  const outcome = shownOutcome.value
  return outcome?.status === 'completed' && 'review' in outcome ? outcome : undefined
})
const result = computed(() => modelOutcome.value?.review)
const searchNotice = computed(() => modelOutcome.value?.notice)
const references = computed<ReviewReference[]>(() => modelOutcome.value?.references ?? [])
const workbookCases = computed(() => {
  const outcome = shownOutcome.value
  return outcome?.status === 'completed' && 'workbook' in outcome ? outcome.workbook : []
})
const demandText = computed(() => detail.value?.demand ?? (reviewInput.value ? reviewDemandText(reviewInput.value) : ''))

const manualSource = computed(() => references.value.find(reference => reference.kind === 'manual'))
const retrievedSources = computed(() => references.value.flatMap((reference, index) =>
  reference.kind === 'capability' && reference.item.knowledge_id ? [{ id: index + 1, item: reference.item }] : [],
))
const isHypothetical = computed(() => manualSource.value?.input.kind === 'hypothetical')
const rows = computed(() => result.value?.requirements.map(requirement =>
  ({ ...requirement, judgment: reviewJudgment(requirement), contextIssue: reviewContextIssue(requirement) })) ?? [])
const firstUnverifiedSource = computed(() => rows.value.find(row => row.related_source_id)?.related_source_id)

function sharedContext(contexts: (NonNullable<TechnicalReview['requirements'][number]['context']> | null | undefined)[]) {
  return reviewContextFields
    .filter(field => field.key !== 'metric' && contexts[0]?.[field.key] &&
      contexts.every(context => context?.[field.key] === contexts[0]?.[field.key]))
    .map(field => ({ ...field, value: contexts[0]?.[field.key] }))
}

const sharedDemandContext = computed(() => sharedContext(rows.value.map(row => row.context)))
const sharedEvidenceContext = computed(() => sharedContext(rows.value.flatMap(row => row.evidence ? [row.evidence.context] : [])))
type RowScope = TechnicalReview['requirements'][number]['context']
function rowContext(context: RowScope, shared: ReturnType<typeof sharedContext>) {
  return reviewContextFields.filter(field => field.key !== 'metric' && context?.[field.key] &&
    !shared.some(common => common.key === field.key))
    .map(field => `${field.label} ${context?.[field.key]}`).join(' · ')
}


function referenceName(id: number) {
  const reference = references.value[id - 1]
  if (!reference) return '查看出处'
  if (reference.kind === 'capability') return reference.item.knowledge_filename || reference.item.knowledge_title || '查看能力资料'
  if (reference.kind === 'manual') return '手动输入'
  return `${reference.kind === 'lead' ? '展会线索' : '营业报告'} · ${reference.row.sheet} 第 ${reference.row.row} 行`
}

function openSource(id: number) {
  const reference = references.value[id - 1]
  if (reference?.kind === 'capability') emit('capabilitySource', reference.item)
  if (reference?.kind === 'lead' || reference?.kind === 'report') emit('customerSource', reference.row, detail.value?.archiveSource ?? undefined)
}

async function openWorkbookRecord(record: EtchingWorkbookCase) {
  const outcome = shownOutcome.value
  previewError.value = ''
  try {
    const knowledgeId = record.source.knowledge_id
    if (!knowledgeId) throw new Error()
    const blob = (!detail.value && workbookBlob.value) || await previewKnowledgeFile(knowledgeId)
    if (disposed || outcome !== shownOutcome.value) return
    const { sheet, row, material } = record
    emit('workbookSource', { blob, sheet, row, material })
  } catch {
    if (!disposed && outcome === shownOutcome.value) previewError.value = '打开刻蚀数据原表失败。'
  }
}

function clearResult() {
  request?.abort()
  latest.value = undefined
  workbookBlob.value = undefined
  error.value = ''
  previewError.value = ''
}

watch([selectedTopic, manualKind, manualCompany, manualText], clearResult)
onMounted(() => void loadHistory())
onBeforeUnmount(() => {
  disposed = true
  request?.abort()
})

async function loadHistory(more = false) {
  const version = ++historyVersion
  historyLoading.value = true
  historyError.value = ''
  try {
    const page = await listTechnicalReviews(props.company?.key, more ? history.value.at(-1)?.id : undefined)
    if (disposed || version !== historyVersion) return
    history.value = more ? [...history.value, ...page.records] : page.records
    historyMore.value = page.more
  } catch {
    if (!disposed && version === historyVersion) historyError.value = '读取初审记录失败，请重试。'
  } finally {
    if (!disposed && version === historyVersion) historyLoading.value = false
  }
}

async function openHistory(id: string) {
  detailLoading.value = true
  historyError.value = ''
  previewError.value = ''
  try {
    const record = await readTechnicalReview(id)
    if (disposed) return
    detail.value = record
    await nextTick()
    detailHeading.value?.focus()
  } catch {
    if (!disposed) historyError.value = '打开初审记录失败，请重试。'
  } finally {
    if (!disposed) detailLoading.value = false
  }
}

async function saveOutcome(id: string, outcome: ReviewHistoryOutcome) {
  saving.value = true
  try {
    await finishTechnicalReview(id, outcome)
    if (!disposed) {
      unsaved.value = unsaved.value.filter(record => record.id !== id)
      history.value = history.value.map(row => row.id === id ? { ...row, status: outcome.status } : row)
      void loadHistory()
    }
  } catch {
    if (!disposed && !unsaved.value.some(record => record.id === id)) unsaved.value.push({ id, outcome })
  } finally {
    if (!disposed) saving.value = false
  }
}

function reviewError(failure: unknown, fallback: string) {
  const message = (failure as { message?: unknown })?.message
  return typeof message === 'string' && /[\u4e00-\u9fff]/.test(message) ? message.slice(0, 1000) : fallback
}

async function buildReview() {
  if (!ready.value || request || saving.value || detailLoading.value || props.sourcesLoading) return
  const input = reviewInput.value
  if (!input) return
  clearResult()
  const controller = new AbortController()
  request = controller
  status.value = '正在登记初审需求…'
  const demand = reviewDemandText(input)
  let id: string | undefined
  let outcome: ReviewHistoryOutcome = { status: 'interrupted' }
  try {
    const saved = await startTechnicalReview('records' in input ? {
      kind: 'archive', customerKey: props.company?.key, company: props.company?.name ?? '', title: input.title, demand,
    } : {
      kind: input.kind, company: input.company, title: demand.split('\n', 1)[0].trim().slice(0, 80), demand,
    })
    id = saved.id
    if (!disposed) history.value = [saved, ...history.value.filter(row => row.id !== id)]
    if (controller.signal.aborted) return
    status.value = '正在检索设备工艺能力库…'
    const capabilities = await props.searchCapabilities(reviewSearchQuery(input))
    if (controller.signal.aborted) return
    if (!capabilities.available) throw new Error(capabilities.message || '设备工艺能力库暂不可用。')
    let notice = capabilities.message
    const workbook = capabilities.items.find(isEtchingWorkbook)
    if (workbook?.knowledge_id && /刻蚀|蚀刻|エッチング|\betch(?:ing)?\b/i.test(demand)) {
      status.value = '正在定位《刻蚀数据.xlsx》对应的原表行…'
      try {
        const blob = await previewKnowledgeFile(workbook.knowledge_id)
        const verified = readEtchingWorkbookReview(await blob.arrayBuffer(), workbook, demand)
        if (controller.signal.aborted) return
        if (verified.length) {
          workbookBlob.value = blob
          outcome = { status: 'completed', workbook: verified }
          return
        }
      } catch {
        if (controller.signal.aborted) return
        notice = '暂时无法读取《刻蚀数据.xlsx》原表，以下按可用知识库片段核对。'
      }
    }
    const prepared = prepareReview(input, capabilities.items)
    status.value = '正在核对需求和技术证据…'
    const reviewed = await generateReview(prepared.request, controller.signal)
    if (controller.signal.aborted) return
    outcome = { status: 'completed', review: reviewed, references: prepared.references, notice }
  } catch (failure) {
    if (controller.signal.aborted) return
    error.value = reviewError(failure, id ? '技术初审生成失败，请重试。' : '未能登记初审需求，请重试。')
    outcome = { status: 'failed', error: error.value }
  } finally {
    if (id) {
      if (!controller.signal.aborted) status.value = '正在保存初审记录…'
      await saveOutcome(id, outcome)
      if (!controller.signal.aborted) latest.value = outcome
    }
    request = undefined
    if (!disposed) status.value = ''
  }
}
</script>

<template>
  <div class="review-page">
    <section v-if="detail" class="review-card" aria-labelledby="review-detail-heading">
      <button type="button" class="source-link" @click="detail = undefined; previewError = ''">返回初审列表</button>
      <h2 id="review-detail-heading" ref="detailHeading" tabindex="-1">{{ detail.title }}</h2>
      <p class="source-meta">
        {{ new Date(detail.createdAt).toLocaleString('zh-CN') }} · {{ reviewHistoryLabels[detail.kind] }} · {{ reviewHistoryLabels[detail.status] }}
        <template v-if="detail.company"> · {{ detail.company }}</template>
      </p>
      <details class="review-original" :open="!result && !workbookCases.length">
        <summary>查看本次登记的需求</summary>
        <p class="quote">{{ detail.demand }}</p>
      </details>
      <p v-if="detail.outcome?.status === 'failed'" class="error">{{ detail.outcome.error }}</p>
      <p v-else-if="detail.status === 'pending'" class="muted">需求已登记，结果尚未写入。</p>
      <p v-else-if="detail.status === 'interrupted'" class="muted">本次初审在生成结果前中断。</p>
      <p v-else-if="!result && !workbookCases.length" class="muted">当前无法查看本次初审的技术资料。</p>
    </section>
    <section v-else class="review-card review-input">
      <form @submit.prevent="buildReview">
        <template v-if="company && selectedTopic">
          <div class="review-controls">
            <label>
              <span>选择已保存的需求</span>
              <select :value="selectedTopic.key" @change="topicKey = ($event.target as HTMLSelectElement).value">
                <option v-for="topic in topics" :key="topic.key" :value="topic.key">{{ topic.title }}{{ reviewBlocker(topic) ? '（待补充）' : '' }}</option>
              </select>
            </label>
          </div>
          <section class="selected-demand" aria-labelledby="selected-demand-heading">
            <h2 id="selected-demand-heading">需求内容</h2>
            <ul v-if="selectedConditions.length">
              <li v-for="condition in selectedConditions" :key="condition">{{ condition }}</li>
            </ul>
            <p v-else class="muted">档案只记录了需求标题。</p>
            <details v-if="selectedSources.length" :key="selectedTopic.key" :open="!selectedConditions.length" class="review-original">
              <summary>查看关联原文摘录</summary>
              <div v-for="source in selectedSources" :key="source.id" class="selected-demand-source">
                <button type="button" class="source-link" @click="emit('customerSource', source.row)">{{ source.label }}</button>
                <p v-if="source.excerpt" class="quote">{{ source.excerpt }}</p>
              </div>
            </details>
          </section>
        </template>
        <p v-else-if="company" class="muted">该客户档案暂无已保存的需求。</p>
        <template v-else>
          <div class="review-controls">
            <label>
              <span>需求类型</span>
              <select v-model="manualKind">
                <option value="unrecorded">尚未录入的真实需求</option>
                <option value="hypothetical">设想需求</option>
              </select>
            </label>
            <label>
              <span>客户名称（选填）</span>
              <input v-model="manualCompany" maxlength="120" />
            </label>
          </div>
          <label class="manual-text">
            <span>需求原文</span>
            <textarea v-model="manualText" required maxlength="3000" rows="6"
              placeholder="填写应用、材料或工艺，再补充可对照的指标或具体问题。例如 6 英寸蓝宝石刻蚀，目标深度 70 μm。" />
          </label>
        </template>
        <p v-if="blocker" class="muted" role="status">暂不初审。{{ blocker }}</p>
        <t-button v-if="!company || selectedTopic" type="submit" theme="primary" :loading="!!status" :disabled="!ready || sourcesLoading || saving || detailLoading">
          {{ result || workbookCases.length ? '重新生成初审结果' : '生成初审结果' }}
        </t-button>
      </form>
      <p v-if="status" class="muted" role="status">{{ status }}</p>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <div v-for="record in unsaved" :key="record.id">
        <p class="error" role="alert">{{ history.find(row => row.id === record.id)?.title || '初审需求' }} · 需求已登记，结果保存失败。</p>
        <t-button variant="outline" :disabled="!!status || saving" @click="saveOutcome(record.id, record.outcome)">重试保存结果</t-button>
      </div>
    </section>

    <p v-if="previewError" class="error" role="alert">{{ previewError }}</p>
    <EtchingWorkbookReview v-if="workbookCases.length" :cases="workbookCases" :demand="demandText" @source="openWorkbookRecord" />
    <template v-else-if="result">
      <section class="review-card" aria-label="技术初审结果">
        <h2>逐项初审</h2>
        <p v-if="manualSource" class="source-meta">
          手动输入 · {{ isHypothetical ? '设想需求（指标为假设）' : '尚未录入的真实需求' }}
          <template v-if="manualSource.input.company"> · {{ manualSource.input.company }}</template>
        </p>
        <details v-if="manualSource && !detail" class="review-original">
          <summary>查看完整手动需求原文</summary>
          <p class="quote">{{ manualSource.input.text }}</p>
        </details>
        <p v-if="result.partial_response" class="muted" role="status">模型输出提前结束。已保留通过原文核对的完整项目，结果可能不完整。</p>
        <p v-else-if="result.needs_clarification" class="muted" role="status">请先确认待补充的技术信息。以下仅展示有原文依据的要求。</p>
        <p v-if="searchNotice" class="muted">{{ searchNotice }}</p>
        <p v-if="!rows.length" class="muted">现有输入中没有可明确提取的要求，请核对下方问题。</p>
        <template v-else>
          <p v-if="sharedDemandContext.length" class="review-context-note">
            <strong>客户共用条件</strong> {{ sharedDemandContext.map(field => `${field.label} ${field.value}`).join(' · ') }}
          </p>
          <p v-if="sharedEvidenceContext.length" class="review-context-note">
            <strong>证据共用条件</strong> {{ sharedEvidenceContext.map(field => `${field.label} ${field.value}`).join(' · ') }}
          </p>
          <div class="review-table" tabindex="0" role="region" aria-label="技术初审对照表">
          <table>
            <thead><tr>
              <th scope="col">{{ isHypothetical ? '假设指标' : '需求及原文' }}</th>
              <th scope="col">技术证据及适用条件</th>
              <th scope="col">初审判断</th>
            </tr></thead>
            <tbody>
              <tr v-for="(row, index) in rows" :key="index">
                <th scope="row">
                  {{ row.label }}
                  <p v-if="rowContext(row.context, sharedDemandContext)" class="review-context-note">{{ rowContext(row.context, sharedDemandContext) }}</p>
                  <p class="quote requirement-quote">{{ row.quote }}</p>
                  <span v-if="manualSource" class="muted">手动输入原文</span>
                  <button v-else type="button" class="source-link" @click="openSource(row.source_id)">{{ referenceName(row.source_id) }}</button>
                </th>
                <td v-if="row.evidence">
                  <strong>{{ row.evidence.model }}</strong>
                  <p v-if="rowContext(row.evidence.context, sharedEvidenceContext)" class="review-context-note">{{ rowContext(row.evidence.context, sharedEvidenceContext) }}</p>
                  <p class="quote">{{ row.evidence.quote }}</p>
                  <button type="button" class="source-link" @click="openSource(row.evidence.source_id)">{{ referenceName(row.evidence.source_id) }}</button>
                  <p>{{ row.evidence.conditions }}</p>
                </td>
                <td v-else-if="row.related_source_id" class="muted">
                  <p>已检索到参考资料，模型引文待核对。</p>
                  <button type="button" class="source-link" @click="openSource(row.related_source_id)">
                    {{ referenceName(row.related_source_id) }}
                  </button>
                </td>
                <td v-else class="muted">
                  {{ retrievedSources.length ? '已检索到资料，本项暂无可核对的直接证据。' : '本次检索未找到可展示的资料。' }}
                </td>
                <td>
                  <strong>{{ row.judgment }}</strong>
                  <p v-if="row.contextIssue" class="muted">{{ row.contextIssue }}。</p>
                  <template v-if="row.evidence?.comparison && row.judgment !== '待验证'">
                    <p>目标 {{ row.evidence.comparison.target }}</p>
                    <p>实测 {{ row.evidence.comparison.observed }}</p>
                  </template>
                </td>
              </tr>
            </tbody>
          </table>
          </div>
        </template>
      </section>
      <section v-if="retrievedSources.length" class="review-card" aria-label="检索到的参考资料">
        <h2>检索到的参考资料</h2>
        <p class="muted">以下是知识库返回的片段，点击可核对原文。逐项判断以通过出处校验的证据为准。</p>
        <details v-for="source in retrievedSources" :key="source.id" :open="source.id === firstUnverifiedSource" class="review-source">
          <summary>{{ referenceName(source.id) }}</summary>
          <p class="quote">{{ source.item.content }}</p>
          <button type="button" class="source-link" @click="openSource(source.id)">打开原文</button>
        </details>
      </section>
      <section v-if="result.questions.length" class="review-card">
        <h2>待确认问题</h2>
        <ul><li v-for="(question, index) in result.questions" :key="index">{{ question }}</li></ul>
      </section>
    </template>

    <section v-if="!detail" class="review-card" aria-labelledby="review-history-heading" :aria-busy="historyLoading || detailLoading">
      <div class="review-list-heading">
        <h2 id="review-history-heading">{{ company ? '该客户的技术初审记录' : '技术初审记录' }}</h2>
        <t-button size="small" variant="outline" :loading="historyLoading" @click="loadHistory()">刷新记录</t-button>
      </div>
      <p v-if="historyError" class="error" role="alert">{{ historyError }}</p>
      <p v-else-if="!history.length" class="muted">{{ historyLoading ? '正在读取初审记录…' : '暂无初审记录。' }}</p>
      <div v-if="history.length" class="review-table history-table" tabindex="0" role="region" aria-label="初审历史列表">
        <table>
          <thead><tr><th scope="col">需求</th><th scope="col">客户</th><th scope="col">来源</th><th scope="col">发起时间</th><th scope="col">状态</th></tr></thead>
          <tbody>
            <tr v-for="record in history" :key="record.id">
              <th scope="row"><button type="button" class="source-link" :disabled="!!status || detailLoading" @click="openHistory(record.id)">{{ record.title }}</button></th>
              <td>{{ record.company || '—' }}</td>
              <td>{{ reviewHistoryLabels[record.kind] }}</td>
              <td><time :datetime="record.createdAt">{{ new Date(record.createdAt).toLocaleString('zh-CN') }}</time></td>
              <td>{{ reviewHistoryLabels[record.status] }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <t-button v-if="historyMore" class="history-more" variant="outline" :disabled="historyLoading" @click="loadHistory(true)">加载更多记录</t-button>
    </section>
  </div>
</template>

<style scoped>
.review-page, form { display: grid; gap: 14px; }
form > button { justify-self: start; }
.review-card { min-width: 0; padding: clamp(14px, 2vw, 24px); border: 1px solid var(--border); border-radius: 16px; background: var(--surface); overflow-wrap: anywhere; }
.review-input { border-top: 3px solid var(--teal); }
.review-controls { display: flex; gap: 12px; flex-wrap: wrap; align-items: end; }
label { display: grid; gap: 6px; min-width: 0; font-weight: 600; }
.review-controls label { flex: 1 1 260px; }
.selected-demand { padding: 12px 14px; border: 1px solid var(--border); border-radius: 8px; }
.selected-demand h2 { margin: 0 0 8px; font-size: 16px; }
.selected-demand-source { margin-top: 8px; }
.selected-demand-source .quote { margin-top: 4px; }
select, input, textarea { box-sizing: border-box; width: 100%; border: 1px solid var(--border); border-radius: 8px; padding: 8px; color: var(--ink); background: var(--surface); font: inherit; font-weight: 400; }
textarea { resize: vertical; }
h2 { margin: 0 0 12px; font-size: 20px; }
p { margin: 8px 0 0; }
.muted, .quote { color: var(--muted); }
.source-meta { color: var(--teal); }
.error { color: var(--td-error-color); }
.quote { white-space: pre-wrap; }
.source-link { border: 0; padding: 0; background: transparent; color: var(--teal); font: inherit; text-align: left; cursor: pointer; overflow-wrap: anywhere; }
.source-link:hover, .source-link:focus-visible { text-decoration: underline; }
.review-original, .review-source { margin-top: 10px; }
.review-source { padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; }
.review-source summary, .review-original summary { color: var(--teal); cursor: pointer; font-weight: 600; }
.review-source .quote { max-height: 14rem; overflow: auto; line-height: 1.6; }
.review-source .source-link { margin-top: 8px; }
.review-table { overflow-x: auto; margin-top: 14px; }
.review-list-heading { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 8px; }
.review-list-heading h2 { margin: 0; }
.history-table th:last-child { width: auto; }
.history-table time { white-space: nowrap; }
.history-table button:disabled { color: var(--muted); cursor: default; text-decoration: none; }
.history-more { margin-top: 12px; }
#review-detail-heading { margin: 10px 0 0; }
table { border-collapse: collapse; width: 100%; min-width: 540px; }
th, td { padding: 10px 12px; border-bottom: 1px solid var(--border); vertical-align: top; text-align: left; }
thead { background: var(--td-bg-color-secondarycontainer); }
table th:last-child { width: 23%; }
.requirement-quote, th .muted { font-weight: 400; }
.review-context-note { color: var(--muted); font-size: .9em; font-weight: 400; }
ul { margin: 0; padding-inline-start: 1.4em; }
li + li { margin-top: 6px; }
</style>
