<script setup lang="ts">
import { useInsightPage } from '@/router/insightRoutes'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import type { KnowledgeReferenceLike, ReferenceSourceTarget } from '@/utils/referenceSources'
import type { ArchivedCompany } from './customerArchive'
import AgentReviewResult from './AgentReviewResult.vue'
import { visibleDemandConditions } from './customerDemands'
import EtchingWorkbookReview from './EtchingWorkbookReview.vue'
import type { EtchingWorkbookCase, EtchingWorkbookSource } from './etchingWorkbookReview'
import { type ReviewHistoricalMeasurements } from './reviewHistoricalMeasurements'
import { comparisonSourceTarget, type ProcessKind } from './processComparison'
import {
  reviewBlocker, reviewDemandText, sourceText, reviewTopics, demandRoute,
  type ReviewReference,
} from './customerTechnicalReview'
import { buildTechnicalReviewRows, reviewEvidenceCondition } from './technicalReviewRows'
import {
  loadTrendReviewInput, type TrendReviewInput,
  finishTechnicalReview, listTechnicalReviews, loadTechnicalReviewMeasurements, readTechnicalReview, readTechnicalReviewWorkbook,
  reviewHistoryLabels, startTechnicalReview, runAgentReview,
  type ReviewArchiveSource, type ReviewHistoryInput, type ReviewHistoryOutcome, type ReviewHistoryRecord, type ReviewHistorySummary,
} from './technicalReviewHistory'
import { listQueuedReviewOutcomes, queueReviewOutcome, removeQueuedReviewOutcome, type PendingReviewOutcome } from './technicalReviewOutbox'
import type { SalesReport } from './salesReports'
import type { SemiconLead } from './semiconLeads'

const insightPage = useInsightPage()
const props = defineProps<{
  company?: ArchivedCompany
  snapshotId?: string
  sourcesLoading: boolean
}>()
const emit = defineEmits<{
  customerSource: [row: SalesReport | SemiconLead, archiveSource?: ReviewArchiveSource]
  capabilitySource: [item: KnowledgeReferenceLike]
  historicalSource: [source: ReferenceSourceTarget]
  workbookSource: [item: EtchingWorkbookSource]
}>()

const topics = computed(() => props.company ? reviewTopics(props.company) : [])
const route = useRoute()
const supplement = ref('')
const topicKey = ref(typeof route.query.topic === 'string' ? route.query.topic : '')
const staleTopic = computed(() => !!props.company && !!route.query.topic &&
  (route.query.snapshot !== props.snapshotId || !topics.value.some(t => t.key === route.query.topic)))
const selectedTopic = computed(() => staleTopic.value ? undefined :
  topics.value.find(topic => topic.key === topicKey.value) ??
  topics.value.find(topic => !reviewBlocker(topic)) ?? topics.value[0],
)
const selectedConditions = computed(() => selectedTopic.value ? visibleDemandConditions(selectedTopic.value) : [])
const selectedSources = computed(() => selectedTopic.value?.records.map(record => ({
  id: record.id,
  label: `${record.date || '未登记日期'} · ${record.kind === 'lead' ? '展会线索' : '营业报告'} · ${record.source.sheet} 第 ${record.source.row} 行`,
  excerpt: sourceText(record),
  row: record.source,
})) ?? [])
const fromTrend = !props.company && typeof route.query.demand === 'string'
const draft = ref<TrendReviewInput>()
const draftError = ref('')
const manualCompany = ref('')
const manualText = ref('')
const manualProcess = ref<ProcessKind | ''>('')
const reviewInput = computed(() => props.company ? selectedTopic.value : {
  company: manualCompany.value.trim(), text: manualText.value.trim(),
})
const ready = computed(() => fromTrend ? !!draft.value : props.company ? !!selectedSources.value.length &&
  !!selectedTopic.value && (demandRoute(selectedTopic.value) !== '商务跟进' || !!supplement.value.trim()) : !!manualText.value.trim())
const latest = ref<ReviewHistoryOutcome>()
const latestId = ref('')
const historical = ref<ReviewHistoricalMeasurements>()
const historicalLoading = ref(false)
const historicalError = ref('')
const status = ref('')
const error = ref('')
const refusal = ref('')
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
const references = computed<ReviewReference[]>(() => modelOutcome.value?.references ?? [])
const workbookCases = computed(() => {
  const outcome = shownOutcome.value
  return outcome?.status === 'completed' || outcome?.status === 'partial' ? outcome.workbook ?? [] : []
})
const workbookSourceAvailable = computed(() => !!detail.value?.workbookSaved)
const demandText = computed(() => detail.value?.demand ?? (reviewInput.value ? reviewDemandText(reviewInput.value) : ''))
const agentResult = computed(() => {
  const outcome = shownOutcome.value
  return outcome && 'agent' in outcome ? outcome.agent : undefined
})
const historicalReviewId = computed(() => detail.value && !agentResult.value &&
  (shownOutcome.value?.status === 'completed' || shownOutcome.value?.status === 'partial') ? detail.value.id : '')
const rows = computed(() => buildTechnicalReviewRows(historical.value?.entries ?? [], result.value?.requirements ?? []))
const expandedRow = ref('')
const historicalFailures = computed(() => historical.value?.entries.filter(entry => entry.error) ?? [])
const measurementsPending = computed(() => historicalLoading.value || !!historicalError.value || historicalFailures.value.length > 0)
const backgroundCases = computed(() => historical.value?.entries.flatMap(entry => {
  if (!entry.result || entry.result.targets.length) return []
  const { libraryId, knowledgeId } = entry
  return entry.result.cases.map(({ item }) => ({ item, document: item.source ?? { libraryId, knowledgeId } }))
}) ?? [])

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
    if (!disposed && outcome === shownOutcome.value) previewError.value = '无法打开本次评估保存的刻蚀原表。'
  }
}

function clearResult() {
  request?.abort()
  refusal.value = ''
  latest.value = undefined
  latestId.value = ''
  error.value = ''
  previewError.value = ''
}

watch(topicKey, () => { supplement.value = '' }, { flush: 'sync' })
watch([() => selectedTopic.value?.key, supplement, manualCompany, manualText, manualProcess], clearResult)
watch(historicalReviewId, id => {
  historical.value = undefined
  expandedRow.value = ''
  void loadHistorical(id)
}, { flush: 'sync' })
onMounted(() => {
  void loadHistory()
  void restorePendingOutcomes()
  if (fromTrend) {
    void loadTrendReviewInput(String(route.query.snapshot || ''), String(route.query.demand))
      .then(input => { if (!disposed) draft.value = input })
      .catch(e => { if (!disposed) draftError.value = reviewError(e, '无法读取需求，请返回需求分析重新选择。') })
  } else if (typeof route.query.review === 'string' && /^[0-9a-f-]{36}$/.test(route.query.review)) {
    void openHistory(route.query.review)
  }
})
onBeforeUnmount(() => {
  disposed = true
  request?.abort()
  historicalRequest?.abort()
})

async function loadHistorical(id = historicalReviewId.value) {
  historicalRequest?.abort()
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
    if (!disposed && version === historyVersion) historyError.value = '读取评估记录失败，请重试。'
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
    if (props.company && record.customerKey !== props.company.key) throw new Error('评估记录不属于当前客户。')
    detail.value = record
    await nextTick()
    detailHeading.value?.focus()
  } catch {
    if (!disposed) historyError.value = '打开评估记录失败，请重试。'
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
    if (!disposed) outboxError.value = '此浏览器无法读取待保存的评估结果。'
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
  if (!ready.value || request || saving.value || detailLoading.value || historicalLoading.value || props.sourcesLoading) return
  const input = reviewInput.value
  if (!input) return
  const company = props.company
  const snapshotId = props.snapshotId
  const process = manualProcess.value || undefined
  clearResult()
  const controller = new AbortController()
  request = controller
  status.value = '正在判断是否具备评估条件…'
  const demand = [reviewDemandText(input), supplement.value.trim()].filter(Boolean).join('\n')
  let saved: ReviewHistorySummary | undefined
  try {
    let registration: ReviewHistoryInput
    if (draft.value) {
      registration = draft.value
    } else if ('records' in input) {
      if (!company || !snapshotId) throw new Error('客户档案版本不可用，请刷新后再试。')
      registration = { kind: 'archive', customerKey: company.key, company: company.name,
        snapshotId, inputVersion: company.inputVersion, topicKey: input.key, supplement: supplement.value.trim(), title: input.title, demand }
    } else {
      registration = { kind: 'manual', company: input.company, title: demand.split('\n', 1)[0].trim().slice(0, 80), demand, process }
    }
    saved = await startTechnicalReview(registration, controller.signal)
    const id = saved.id
    if (!disposed) history.value = [saved, ...history.value.filter(row => row.id !== id)]
    if (controller.signal.aborted) return
    latestId.value = id
    status.value = '正在核对三库资料与设备实测…'
    const outcome = await runAgentReview(id, controller.signal)
    if (controller.signal.aborted) return
    latest.value = outcome
    if (outcome.status === 'failed') error.value = outcome.error
  } catch (failure) {
    if (controller.signal.aborted) return
    const message = reviewError(failure, saved ? '评估报告生成失败，请重试。' : '未能登记评估需求，请重试。')
    if (!saved && (failure as { status?: number })?.status === 422) refusal.value = message
    else error.value = message
  } finally {
    if (saved && !disposed) void loadHistory()
    request = undefined
    if (!disposed) status.value = ''
  }
}
</script>

<template>
  <div class="review-page">
    <RouterLink v-if="route.query.from === 'list'" class="source-link" :to="{name:insightPage('customerInsights'),query:{tab:'trends',view:'list'}}">返回档案需求清单</RouterLink>
    <section v-if="detail" class="review-card" aria-labelledby="review-detail-heading">
      <button type="button" class="source-link" @click="detail = undefined; previewError = ''">返回技术评估列表</button>
      <h2 id="review-detail-heading" ref="detailHeading" tabindex="-1">{{ detail.title }}</h2>
      <p class="source-meta">
        {{ new Date(detail.createdAt).toLocaleString('zh-CN') }} · {{ reviewHistoryLabels[detail.kind] }} · {{ reviewHistoryLabels[detail.status] }}
        <template v-if="detail.company"> · {{ detail.company }}</template>
        <template v-if="detail.process"> · {{ detail.process === 'etching' ? '刻蚀' : '成膜' }}</template>
      </p>
      <router-link v-if="detail.kind === 'demand' && detail.linkedDemand && !detail.legacyProcess" class="source-link"
        :to="{ name: insightPage('customerInsightTechnicalReview'), query: { snapshot: detail.linkedSnapshot, demand: detail.linkedDemand } }">核对需求并重新评估</router-link>
      <p v-if="detail.legacyProcess" class="muted">历史简版报告仅列出当时选用的资料。未列出实测值的指标可重新评估。</p>
      <details class="review-original" :open="!agentResult && !result && !workbookCases.length">
        <summary>查看本次登记的需求</summary>
        <p class="quote">{{ detail.demand }}</p>
        <p v-if="detail.supplement" class="muted">其中本次补充的内容为「{{ detail.supplement }}」</p>
        <div v-for="source in detail.customerEvidence" :key="source.sourceId" class="selected-demand-source">
          <strong>{{ source.date }} · {{ source.kind === 'lead' ? '展会线索' : '营业报告' }} · {{ source.sheet }} 第 {{ source.row }} 行</strong>
          <p class="quote">{{ source.text }}</p>
        </div>
      </details>
      <p v-if="detail.outcome?.status === 'failed'" class="error">{{ detail.outcome.error }}</p>
      <p v-else-if="detail.status === 'pending'" class="muted">{{ shownOutcome ? '下方结果保存在此浏览器，等待写入历史。' : '需求已登记，结果尚未写入。' }}</p>
      <p v-else-if="detail.status === 'interrupted'" class="muted">本次评估在生成结果前中断。</p>
      <p v-else-if="!agentResult && !result && !workbookCases.length" class="muted">当前无法查看本次评估的技术资料。</p>
    </section>
    <section v-else class="review-card review-input">
      <h2>技术可行性评估</h2>
      <form @submit.prevent="buildReview">
        <template v-if="fromTrend">
          <router-link class="source-link" :to="{ name: insightPage('customerInsights'), query: { tab: 'trends' } }">返回需求分析</router-link>
          <p v-if="draftError" class="error" role="alert">{{ draftError }}</p>
          <p v-else-if="!draft" role="status">正在读取技术要求…</p>
          <template v-else>
            <h3>{{ draft.company }}</h3>
            <p class="muted">以下汇总了该事项历次记录中的技术要求。请核对原文，确认属于同一项目后再生成评估报告。</p>
            <div v-for="(entry, index) in draft.evidence" :key="index">
              <small>{{ entry.date }} · {{ entry.kind === 'lead' ? '展会线索' : '营业报告' }} · {{ entry.sheet }} 第 {{ entry.row }} 行</small>
              <details v-if="entry.context.length">
                <summary>查看验证背景（不作为验收要求）</summary>
                <p class="quote">{{ entry.context.join('\n') }}</p>
              </details>
              <p class="quote">{{ entry.excerpts.join('\n') }}</p>
            </div>
          </template>
        </template>
        <template v-else-if="company && selectedTopic">
          <div class="review-controls">
            <label>
              <span>选择已保存的需求</span>
              <select :value="selectedTopic.key" @change="topicKey = ($event.target as HTMLSelectElement).value">
                <option v-for="topic in topics" :key="topic.key" :value="topic.key">{{ topic.title }}（{{ demandRoute(topic) }}）</option>
              </select>
            </label>
          </div>
          <section class="selected-demand" aria-labelledby="selected-demand-heading">
            <h2 id="selected-demand-heading">{{ selectedTopic.title }}</h2>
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
          <label class="manual-text">
            <span>补充技术要求{{ demandRoute(selectedTopic) === '商务跟进' ? '（必填）' : '（选填）' }}</span>
            <span v-if="reviewBlocker(selectedTopic)" class="muted">{{ reviewBlocker(selectedTopic) }}</span>
            <span v-if="selectedTopic.question" class="muted">待确认　{{ selectedTopic.question }}</span>
            <textarea v-model="supplement" :maxlength="Math.max(0,30000-reviewDemandText(selectedTopic).length-1)" rows="3"
              placeholder="填写已确认的材料、工艺目标或缺陷。补充内容只保存在本次评估中。" />
          </label>
          <p class="muted">评估时将附上关联原文供核对。其他项目和我方历史实绩不作为本次要求。</p>
        </template>
        <p v-else-if="staleTopic" role="alert">该需求已更新，请返回客户档案重新选择。</p>
        <p v-else-if="company" class="muted">该客户档案暂无已保存的需求。</p>
        <template v-else>
          <div class="review-controls">
            <label>
              <span>客户名称（选填）</span>
              <input v-model="manualCompany" maxlength="120" />
            </label>
            <label>
              <span>工艺</span>
              <select v-model="manualProcess">
                <option value="">自动识别</option>
                <option value="etching">刻蚀</option>
                <option value="deposition">成膜</option>
              </select>
            </label>
          </div>
          <RouterLink class="source-link" :to="{name:insightPage('customerInsights'),query:{tab:'trends',view:'list'}}">从客户档案选择需求 →</RouterLink>
          <label class="manual-text">
            <span>需求原文</span>
            <textarea v-model="manualText" required maxlength="30000" rows="6"
              placeholder="填写应用、材料或工艺，再补充可对照的指标或具体问题。例如 6 英寸蓝宝石刻蚀，目标深度 70 μm。" />
          </label>
        </template>
        <t-button v-if="!company || selectedTopic" type="submit" theme="primary"
          :loading="!!status || historicalLoading" :disabled="!ready || sourcesLoading || saving || detailLoading">
          {{ latestId ? '重新生成评估报告' : '生成评估报告' }}
        </t-button>
      </form>
      <p v-if="status" class="muted" role="status">{{ status }}</p>
      <p v-if="refusal" role="status" class="muted"><strong>未发起评估</strong>　{{ refusal }}</p>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
    </section>

    <p v-if="outboxError" class="error" role="alert">{{ outboxError }}</p>
    <section v-for="record in unsaved.filter(item => !detail || detail.id === item.id)" :key="record.id" class="review-card">
      <p class="error" role="status">{{ record.title }} · 结果待保存</p>
      <t-button variant="outline" :disabled="!!status || saving" @click="saveOutcome(record)">重试保存结果</t-button>
    </section>
    <p v-if="previewError" class="error" role="alert">{{ previewError }}</p>
    <AgentReviewResult v-if="agentResult" :key="agentResult.sessionId" :result="agentResult" :in-history="!!detail"
      @source="emit('historicalSource', $event)" />
    <article v-else-if="result || historicalReviewId" class="review-card review-results" aria-labelledby="review-result-heading">
      <h2 id="review-result-heading">评估结果</h2>
      <div v-if="rows.length" class="review-table" tabindex="0" role="region" aria-label="评估指标">
        <table>
          <thead><tr><th scope="col">指标</th><th scope="col">需求</th><th scope="col">历史实测</th><th scope="col">判断</th></tr></thead>
          <tbody>
            <template v-for="row in rows" :key="row.key">
              <tr>
                <th scope="row">
                  {{ row.label }}
                  <small v-if="row.material || row.process" class="metric-scope">
                    {{ [row.material, row.process === 'etching' ? '刻蚀' : row.process === 'deposition' ? '成膜' : ''].filter(Boolean).join(' · ') }}
                  </small>
                </th>
                <td class="metric-value">{{ row.target }}</td>
                <td class="metric-value">
                  <template v-if="row.readings.length">
                    {{ row.readings[0].value || '见依据' }}
                    <small v-if="row.readings.length > 1" class="metric-scope">共 {{ row.readings.length }} 条</small>
                  </template>
                  <template v-else-if="row.judgment.tone !== 'neutral'">{{ row.requirements[0]?.evidence?.comparison?.observed || '—' }}</template>
                  <span v-else class="muted">{{ historicalLoading ? '检索中' : '—' }}</span>
                </td>
                <td>
                  <div class="metric-decision">
                    <strong :class="`decision-${row.judgment.tone}`">{{ measurementsPending && row.judgment.label === '缺实测' ? '待核对' : row.judgment.label }}</strong>
                    <button type="button" class="source-link" :aria-expanded="expandedRow === row.key"
                      :aria-label="`查看${row.label}的依据`" @click="expandedRow = expandedRow === row.key ? '' : row.key">
                      {{ expandedRow === row.key ? '收起' : '依据' }}
                    </button>
                  </div>
                </td>
              </tr>
              <tr v-if="expandedRow === row.key" class="metric-details">
                <td colspan="4">
                  <p class="quote">{{ row.quote }}</p>
                  <ul v-if="row.readings.length" class="metric-evidence">
                    <li v-for="(reading, index) in row.readings" :key="index">
                      <strong>{{ reading.caseName || '补查实测' }} · {{ reading.judgment.label }}</strong>
                      <p class="quote">{{ reading.quote }}</p>
                      <p v-if="reading.conditions" class="muted">{{ reading.conditions }}</p>
                      <p v-if="reading.judgment.detail" class="muted">{{ reading.judgment.detail }}</p>
                      <button v-if="reading.document?.knowledgeId" type="button" class="source-link"
                        @click="emit('historicalSource', comparisonSourceTarget(reading.document, reading.quote))">
                        {{ reading.document.page ? `原文 · PDF 第 ${reading.document.page} 页` : '原文' }}
                      </button>
                      <button v-if="reading.excerpt" type="button" class="source-link" @click="emit('historicalSource', reading.excerpt)">原文</button>
                    </li>
                  </ul>
                  <div v-for="(requirement, index) in row.requirements" :key="index" class="metric-reference">
                    <p v-if="requirement.quote !== row.quote" class="quote">{{ requirement.quote }}</p>
                    <button v-if="references[requirement.source_id - 1] && references[requirement.source_id - 1].kind !== 'manual'"
                      type="button" class="source-link" @click="openSource(requirement.source_id)">{{ referenceName(requirement.source_id) }}</button>
                    <template v-if="requirement.evidence">
                      <p><strong>{{ requirement.evidence.model }} · 设备资料</strong></p>
                      <p class="quote">{{ requirement.evidence.quote }}</p>
                      <p v-if="reviewEvidenceCondition(requirement)" class="muted">{{ reviewEvidenceCondition(requirement) }}</p>
                      <button type="button" class="source-link" @click="openSource(requirement.evidence.source_id)">{{ referenceName(requirement.evidence.source_id) }}</button>
                    </template>
                    <button v-else-if="requirement.related_source_id" type="button" class="source-link"
                      @click="openSource(requirement.related_source_id)">{{ referenceName(requirement.related_source_id) }}（待核对）</button>
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <p v-else-if="!historicalLoading && !status" class="muted">暂无可对照的指标。</p>
      <p v-if="historicalLoading" class="muted" role="status">正在检索实测…</p>
      <p v-if="result?.partial_response" class="muted" role="status">结果不完整。</p>
      <p v-if="historical?.ambiguous" class="muted">部分指标需确认工艺归属。</p>
      <p v-if="historicalError" class="error" role="alert">{{ historicalError }}</p>
      <p v-for="(entry, index) in historicalFailures" :key="index" class="error" role="status">
        {{ entry.process === 'etching' ? '刻蚀' : '成膜' }} · {{ entry.error }}
      </p>
      <button v-if="historicalError || historicalFailures.length" type="button" class="source-link"
        :disabled="historicalLoading" @click="loadHistorical()">重试实测检索</button>
      <div v-if="result?.questions.length" class="review-questions">
        <h3>待确认</h3>
        <ul><li v-for="question in result.questions" :key="question">{{ question }}</li></ul>
      </div>
      <details v-if="backgroundCases.length" class="review-original">
        <summary>同材料案例（{{ backgroundCases.length }}）</summary>
        <ul>
          <li v-for="({ item, document }, index) in backgroundCases" :key="index">
            {{ item.materialLabel }} · {{ item.model }}
            <button v-if="document.knowledgeId" type="button" class="source-link"
              @click="emit('historicalSource', comparisonSourceTarget(document))">原文</button>
          </li>
        </ul>
      </details>
      <details v-if="workbookCases.length" class="review-original">
        <summary>保存的刻蚀原表</summary>
        <EtchingWorkbookReview :cases="workbookCases" :demand="demandText" :source-available="workbookSourceAvailable" @source="openWorkbookRecord" />
      </details>
    </article>

    <section v-if="!detail" class="review-card" aria-labelledby="review-history-heading" :aria-busy="historyLoading || detailLoading">
      <div class="review-list-heading">
        <h2 id="review-history-heading">{{ company ? '该客户的技术评估记录' : '技术评估记录' }}</h2>
        <t-button size="small" variant="outline" :loading="historyLoading" @click="loadHistory()">刷新记录</t-button>
      </div>
      <p v-if="historyError" class="error" role="alert">{{ historyError }}</p>
      <p v-else-if="!history.length" class="muted">{{ historyLoading ? '正在读取评估记录…' : '暂无评估记录。' }}</p>
      <div v-if="history.length" class="review-table history-table" tabindex="0" role="region" aria-label="评估历史列表">
        <table>
          <thead><tr><th scope="col">需求</th><th scope="col">客户</th><th scope="col">来源</th><th scope="col">发起时间</th><th scope="col">状态</th></tr></thead>
          <tbody>
            <tr v-for="record in history" :key="record.id">
              <th scope="row"><button type="button" class="source-link" :disabled="!!status || detailLoading" @click="openHistory(record.id)">{{ record.title }}</button></th>
              <td>{{ record.company || '—' }}</td>
              <td>{{ reviewHistoryLabels[record.kind] }}{{ record.legacyProcess ? ' · 历史简版' : '' }}</td>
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
.review-page, form { display: grid; gap: 14px; min-width: 0; }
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
.review-original { margin-top: 10px; }
.review-original summary { color: var(--teal); cursor: pointer; font-weight: 600; }
.review-results .review-table { margin-top: 0; }
.review-results table { min-width: 420px; }
.review-results table th:last-child { width: auto; }
.metric-scope { display: block; color: var(--muted); font-weight: 400; }
.metric-value { font-variant-numeric: tabular-nums; }
.metric-decision { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 10px; }
.metric-decision strong { white-space: nowrap; }
.decision-positive { color: var(--td-success-color); }
.decision-warning { color: var(--td-error-color); }
.metric-details td { padding: 12px; background: var(--td-bg-color-secondarycontainer); }
.metric-details p { margin: 4px 0; }
.metric-evidence, .metric-reference { margin-top: 10px; }
.review-questions { margin-top: 16px; }
.review-questions h3 { margin: 0 0 6px; font-size: 15px; }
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
ul { margin: 0; padding-inline-start: 1.4em; }
li + li { margin-top: 6px; }
@media (max-width: 640px) {
  .review-results table { min-width: 0; font-size: 13px; }
  .review-results th, .review-results td { padding: 9px 5px; }
  .metric-decision strong { white-space: normal; }
}
</style>
