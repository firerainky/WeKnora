<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useAuthStore } from '@/stores/auth'
import type { KnowledgeReferenceLike } from '@/utils/referenceSources'
import type { ArchivedCompany } from './customerArchive'
import type { Evidence } from './customerBrief'
import { visibleDemandConditions } from './customerDemands'
import EtchingWorkbookReview from './EtchingWorkbookReview.vue'
import ProcessComparisonResults from './ProcessComparisonResults.vue'
import type { EtchingWorkbookCase, EtchingWorkbookSource } from './etchingWorkbookReview'
import { hasHistoricalMeasurement, type ReviewHistoricalMeasurements } from './reviewHistoricalMeasurements'
import {
  prepareReview, reviewBlocker, reviewContextFields, reviewContextIssue, reviewDemandText, reviewJudgment, reviewSearchQuery, reviewSourceExcerpt, reviewTopics,
  type ManualRequirement, type ReviewReference, type TechnicalReview,
} from './customerTechnicalReview'
import { useTechnicalReview } from './customerTechnicalReviewGenerator'
import {
  finishTechnicalReview, listTechnicalReviews, loadTechnicalReviewMeasurements, readTechnicalReview, readTechnicalReviewWorkbook,
  reviewHistoryLabels, startTechnicalReview,
  type ReviewArchiveSource, type ReviewHistoryInput, type ReviewHistoryOutcome, type ReviewHistoryRecord, type ReviewHistorySummary,
} from './technicalReviewHistory'
import { listQueuedReviewOutcomes, queueReviewOutcome, removeQueuedReviewOutcome, type PendingReviewOutcome } from './technicalReviewOutbox'
import type { SalesReport } from './salesReports'
import type { SemiconLead } from './semiconLeads'

const props = defineProps<{
  company?: ArchivedCompany
  snapshotId?: string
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
const latestId = ref('')
const historical = ref<ReviewHistoricalMeasurements>()
const historicalLoading = ref(false)
const historicalError = ref('')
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
const unsaved = ref<PendingReviewOutcome[]>([])
const outboxError = ref('')
const saving = ref(false)
const generateReview = useTechnicalReview()
const auth = useAuthStore()
const activeOwner = computed(() => JSON.stringify([auth.effectiveTenantId, auth.currentUserId]))
const owner = activeOwner.value
let request: AbortController | undefined
let historicalRequest: AbortController | undefined
let historyVersion = 0
let disposed = false

const shownOutcome = computed(() => detail.value ? detail.value.outcome ??
  unsaved.value.find(record => record.id === detail.value?.id)?.outcome : latest.value)
const modelOutcome = computed(() => {
  const outcome = shownOutcome.value
  return (outcome?.status === 'completed' || outcome?.status === 'partial') && outcome.review ? outcome : undefined
})
const result = computed(() => modelOutcome.value?.review)
const searchNotice = computed(() => {
  const outcome = shownOutcome.value
  return outcome?.status === 'completed' || outcome?.status === 'partial' ? outcome.notice : undefined
})
const references = computed<ReviewReference[]>(() => modelOutcome.value?.references ?? [])
const workbookCases = computed(() => {
  const outcome = shownOutcome.value
  return outcome?.status === 'completed' || outcome?.status === 'partial' ? outcome.workbook ?? [] : []
})
const workbookSourceAvailable = computed(() => !!detail.value?.workbookSaved)
const demandText = computed(() => detail.value?.demand ?? (reviewInput.value ? reviewDemandText(reviewInput.value) : ''))
const historicalReviewId = computed(() => shownOutcome.value && shownOutcome.value.status !== 'interrupted'
  ? (detail.value?.id || latestId.value) : '')

const manualSource = computed(() => references.value.find(reference => reference.kind === 'manual'))
const retrievedSources = computed(() => references.value.flatMap((reference, index) =>
  reference.kind === 'capability' && reference.item.knowledge_id ? [{ id: index + 1, item: reference.item }] : [],
))
const isHypothetical = computed(() => (detail.value?.kind ?? manualKind.value) === 'hypothetical' && (!!detail.value || !props.company))
const rows = computed(() => result.value?.requirements.map(requirement =>
  ({
    ...requirement,
    inHistorical: hasHistoricalMeasurement(historical.value?.entries ?? [], requirement),
    judgment: reviewJudgment(requirement),
    contextIssue: reviewContextIssue(requirement),
  })) ?? [])
const citedRowCount = computed(() => rows.value.filter(row => row.evidence || row.inHistorical).length)
const firstUnverifiedSource = computed(() => rows.value.find(row => row.related_source_id)?.related_source_id)

function sharedContext(contexts: (NonNullable<TechnicalReview['requirements'][number]['context']> | null | undefined)[]) {
  return reviewContextFields
    .filter(field => field.key !== 'metric' && contexts[0]?.[field.key] &&
      contexts.every(context => context?.[field.key] === contexts[0]?.[field.key]))
    .map(field => ({ ...field, value: contexts[0]?.[field.key] }))
}

const sharedDemandContext = computed(() => sharedContext(rows.value.map(row => row.context)))
const sharedEvidenceContext = computed(() => sharedContext(rows.value.flatMap(row => !row.inHistorical && row.evidence ? [row.evidence.context] : [])))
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
  const id = detail.value?.id ?? latestId.value
  if (!id || !workbookSourceAvailable.value) return
  previewError.value = ''
  try {
    const blob = await readTechnicalReviewWorkbook(id)
    if (disposed || outcome !== shownOutcome.value) return
    const { sheet, row, material } = record
    emit('workbookSource', { blob, sheet, row, material })
  } catch {
    if (!disposed && outcome === shownOutcome.value) previewError.value = '无法打开本次初审保存的刻蚀原表。'
  }
}

function clearResult() {
  request?.abort()
  latest.value = undefined
  latestId.value = ''
  error.value = ''
  previewError.value = ''
}

watch([() => selectedTopic.value?.key, manualKind, manualCompany, manualText], clearResult)
watch(historicalReviewId, id => { void loadHistorical(id) }, { flush: 'sync' })
onMounted(() => {
  void loadHistory()
  void restorePendingOutcomes()
})
onBeforeUnmount(() => {
  disposed = true
  request?.abort()
  historicalRequest?.abort()
})

async function loadHistorical(id = historicalReviewId.value) {
  historicalRequest?.abort()
  historical.value = undefined
  historicalError.value = ''
  historicalLoading.value = !!id
  if (!id) return
  const controller = new AbortController()
  historicalRequest = controller
  try {
    const response = await loadTechnicalReviewMeasurements(id, controller.signal)
    if (!controller.signal.aborted) historical.value = response
  } catch (failure) {
    if (!controller.signal.aborted) historicalError.value = reviewError(failure, '读取历史实测失败，请重试。')
  } finally {
    if (!controller.signal.aborted) historicalLoading.value = false
  }
}

async function loadHistory(more = false) {
  const version = ++historyVersion
  historyLoading.value = true
  historyError.value = ''
  try {
    const page = await listTechnicalReviews(props.company?.key, more ? history.value.at(-1)?.id : undefined)
    if (disposed || version !== historyVersion) return
    history.value = more ? [...history.value, ...page.records] : page.records
    historyMore.value = page.more
    reconcilePendingOutcomes()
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

async function restorePendingOutcomes() {
  try {
    const records = await listQueuedReviewOutcomes(owner)
    if (disposed) return
    const customerKey = props.company?.key
    unsaved.value = [...new Map([...records.filter(record => !customerKey || record.customerKey === customerKey), ...unsaved.value]
      .map(record => [record.id, record])).values()]
    reconcilePendingOutcomes()
  } catch {
    if (!disposed) outboxError.value = '此浏览器无法读取待保存的初审结果。'
  }
}

function reconcilePendingOutcomes() {
  const savedIds = new Set(history.value.filter(record => record.status !== 'pending').map(record => record.id))
  const saved = unsaved.value.filter(record => savedIds.has(record.id))
  if (!saved.length) return
  unsaved.value = unsaved.value.filter(record => !savedIds.has(record.id))
  void Promise.allSettled(saved.map(removeQueuedReviewOutcome))
}

async function saveOutcome(record: PendingReviewOutcome) {
  saving.value = true
  const { id, outcome } = record
  let queued = false
  try {
    await queueReviewOutcome(record)
    queued = true
  } catch {
    // Still attempt the server write if browser storage is unavailable.
  }
  try {
    if (activeOwner.value !== owner) return
    await finishTechnicalReview(id, outcome)
    if (queued) await removeQueuedReviewOutcome(record).catch(() => {})
    if (!disposed) {
      unsaved.value = unsaved.value.filter(record => record.id !== id)
      history.value = history.value.map(row => row.id === id ? { ...row, status: outcome.status } : row)
      if (detail.value?.id === id) await openHistory(id)
      void loadHistory()
    }
  } catch {
    if (!disposed && !unsaved.value.some(item => item.id === id)) unsaved.value.push(record)
    if (!disposed && !queued) outboxError.value = '此浏览器无法保留待保存结果，请在当前页面重试。'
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
  const company = props.company
  const snapshotId = props.snapshotId
  clearResult()
  const controller = new AbortController()
  request = controller
  status.value = '正在登记初审需求…'
  const demand = reviewDemandText(input)
  let saved: ReviewHistorySummary | undefined
  let outcome: ReviewHistoryOutcome = { status: 'interrupted' }
  try {
    let registration: ReviewHistoryInput
    if ('records' in input) {
      if (!company || !snapshotId) throw new Error('客户档案版本不可用，请刷新后再试。')
      registration = { kind: 'archive', customerKey: company.key, company: company.name,
        snapshotId, inputVersion: company.inputVersion, title: input.title, demand }
    } else {
      registration = { kind: input.kind, company: input.company, title: demand.split('\n', 1)[0].trim().slice(0, 80), demand }
    }
    saved = await startTechnicalReview(registration)
    const id = saved.id
    if (!disposed) history.value = [saved, ...history.value.filter(row => row.id !== id)]
    if (controller.signal.aborted) return
    status.value = '正在检索设备工艺能力库…'
    const capabilities = await props.searchCapabilities(reviewSearchQuery(input))
    if (controller.signal.aborted) return
    const prepared = prepareReview(input, capabilities.items)
    status.value = '正在核对需求和技术证据…'
    const reviewed = await generateReview(prepared.request, controller.signal)
    if (controller.signal.aborted) return
    outcome = { status: reviewed.partial_response ? 'partial' : 'completed', review: reviewed, references: prepared.references, notice: capabilities.message }
  } catch (failure) {
    if (controller.signal.aborted) return
    const message = reviewError(failure, saved ? '技术初审生成失败，请重试。' : '未能登记初审需求，请重试。')
    error.value = message
    outcome = { status: 'failed', error: message }
  } finally {
    if (saved) {
      if (!controller.signal.aborted) status.value = '正在保存初审记录…'
      await saveOutcome({ id: saved.id, owner, customerKey: saved.customerKey, title: saved.title, outcome })
      if (!controller.signal.aborted) {
        latest.value = outcome
        latestId.value = saved.id
      }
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
      <p v-else-if="detail.status === 'pending'" class="muted">{{ shownOutcome ? '下方结果保存在此浏览器，等待写入历史。' : '需求已登记，结果尚未写入。' }}</p>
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
    </section>

    <p v-if="outboxError" class="error" role="alert">{{ outboxError }}</p>
    <section v-for="record in unsaved.filter(item => !detail || detail.id === item.id)" :key="record.id" class="review-card">
      <p class="error" role="status">{{ record.title }} · 结果待保存</p>
      <t-button variant="outline" :disabled="!!status || saving" @click="saveOutcome(record)">重试保存结果</t-button>
    </section>
    <p v-if="previewError" class="error" role="alert">{{ previewError }}</p>
    <p v-if="searchNotice && !result" class="review-card" role="status">{{ searchNotice }}</p>
    <template v-if="result">
      <section class="review-card" aria-label="技术初审结果">
        <h2>需求与证据核对</h2>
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
          <p class="muted">已提取 {{ rows.length }} 项需求，{{ citedRowCount }} 项有可核对的证据。</p>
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
                <td v-if="row.inHistorical" class="muted">同项数据见下方「历史实测」。</td>
                <td v-else-if="row.evidence">
                  <strong>{{ row.evidence.model }}</strong>
                  <p v-if="rowContext(row.evidence.context, sharedEvidenceContext)" class="review-context-note">{{ rowContext(row.evidence.context, sharedEvidenceContext) }}</p>
                  <p class="quote">{{ row.evidence.quote }}</p>
                  <button type="button" class="source-link" @click="openSource(row.evidence.source_id)">{{ referenceName(row.evidence.source_id) }}</button>
                  <p class="muted">模型归纳 · {{ row.evidence.conditions }}</p>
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
                <td v-if="row.inHistorical"><a class="source-link" href="#review-historical-measurements">查看实测对照</a></td>
                <td v-else>
                  <strong>{{ row.judgment === '缺资料' ? '本次未找到直接证据' : row.judgment }}</strong>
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
    </template>
    <section v-if="historicalReviewId" id="review-historical-measurements" class="review-card"
      aria-labelledby="review-historical-heading" :aria-busy="historicalLoading">
      <h2 id="review-historical-heading">历史实测</h2>
      <p v-if="isHypothetical" class="source-meta">本次要求来自设想需求。</p>
      <p v-if="historicalLoading" class="muted" role="status">正在用本次需求查找相近的刻蚀与成膜案例…</p>
      <p v-if="historicalError" class="error" role="alert">{{ historicalError }}</p>
      <template v-if="historical">
        <p v-if="historical.ambiguous" class="muted">
          有些要求同时提到刻蚀和成膜，暂无法确定指标归属。可以分行写出各工序的材料和指标后重新初审。
        </p>
        <p v-else-if="!historical.entries.length" class="muted">本次需求未识别到可自动对照的刻蚀或成膜指标。</p>
        <div v-for="(entry, index) in historical.entries" :key="index" class="historical-entry">
          <ProcessComparisonResults v-if="entry.result" :result="entry.result" :source="entry" :process="entry.process" />
          <p v-else class="error" role="status">{{ entry.process === 'deposition' ? '成膜' : '刻蚀' }} · {{ entry.error }}</p>
        </div>
      </template>
      <t-button v-if="historicalError || historical?.entries.some(entry => entry.error)" variant="outline"
        :loading="historicalLoading" @click="loadHistorical()">重试读取实测</t-button>
      <details v-if="workbookCases.length" class="review-original">
        <summary>查看当时保存的刻蚀工作簿实测</summary>
        <EtchingWorkbookReview :cases="workbookCases" :demand="demandText" :source-available="workbookSourceAvailable"
          :hypothetical="isHypothetical" @source="openWorkbookRecord" />
      </details>
    </section>
    <template v-if="result">
      <section v-if="result.questions.length" class="review-card">
        <h2>待确认问题</h2>
        <ul><li v-for="(question, index) in result.questions" :key="index">{{ question }}</li></ul>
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
              <td>{{ record.status === 'pending' && unsaved.some(item => item.id === record.id) ? '结果待保存' : reviewHistoryLabels[record.status] }}</td>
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
.historical-entry { margin: 12px 0; }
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
