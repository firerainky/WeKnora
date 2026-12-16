<script setup lang="ts">
import { useInsightPage } from '@/router/insightRoutes'
import ReviewInsightsPanel from './ReviewInsightsPanel.vue'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import CustomerInsightsHeader from './CustomerInsightsHeader.vue'
import ResearchWorkbench from './ResearchWorkbench.vue'
import ResearchPlanActions from './ResearchPlanActions.vue'
import ChatReferenceSourceView from '@/components/ChatReferenceSourceView.vue'
import DocumentPreview from '@/components/document-preview.vue'
import { useAuthStore } from '@/stores/auth'
import { get, getDown, post } from '@/utils/request'
import type { ReferenceSourceTarget } from '@/utils/referenceSources'
import type { SourceLocateRequest } from '@/utils/sourceLocator'
import type { ArchiveFile } from './customerArchive'
import {
  archivedResearchCollaborations, normalizeResearchMetrics, researchDashboardPath, researchMetricLabel, researchVerificationPlans, type ResearchDashboardEvidence, type ResearchDashboardState,
} from './researchDashboard'

const insightPage = useInsightPage()
const dashboardRoute = { name: insightPage('customerResearchDashboard') }
const details = (section: string, id?: string) => ({ name: insightPage('customerResearchDashboardDetail'), params: { section, id } })
const auth = useAuthStore()
const route = useRoute()
const state = ref<ResearchDashboardState>({ snapshot: null, job: null })
const loading = ref(true)
const starting = ref(false)
const error = ref('')
let workspaceVersion = 0
let poll: ReturnType<typeof setTimeout> | undefined
let migrationStarted = false

const main = ref<HTMLElement>()
const snapshot = computed(() => state.value.snapshot?.coverage?.kind === 'all' ? state.value.snapshot : null)
const hasLegacySnapshot = computed(() => !!state.value.snapshot && !snapshot.value)
const coverageLabel = computed(() => {
  const coverage = snapshot.value?.coverage
  if (!coverage?.firstDate || !coverage.lastDate) return '全量资料 · 原表未登记有效日期'
  return `全量资料 · 有日期记录 ${coverage.firstDate} 至 ${coverage.lastDate}`
})
const topics = computed(() => {
  const value = snapshot.value
  return value?.topics.map(topic => ({ ...topic, metrics: normalizeResearchMetrics(topic.metrics, value.evidence) })) ?? []
})
const sharedTopics = computed(() => topics.value.filter(topic => topic.customers > 1))
const recommendations = computed(() => (snapshot.value?.findingsVersion ?? 0) >= 2 && snapshot.value ? snapshot.value.recommendations : researchVerificationPlans(sharedTopics.value))
const collaborations = computed(() => {
  const value = snapshot.value
  if (!value) return []
  return (value.findingsVersion ?? 0) >= 2 ? value.collaborations : archivedResearchCollaborations(value, sharedTopics.value)
})
const section = computed(() => route.params.section)
const running = computed(() => state.value.job?.state === 'running')
const jobStatus = computed(() => {
  const job = state.value.job
  if (job?.phase === 'extracting') return `正在提取技术需求 · ${job.done} / ${job.total} 批`
  if (job?.phase === 'retrieving') return '智能体正在研判课题与检索知识库 · 第 ' + (job.done + 1) + ' / ' + job.total + ' 组'
  if (job?.phase === 'reviewing') return '正在独立复核客户要求与技术依据 · ' + job.done + ' / ' + job.total + ' 组'
  if (job?.phase === 'synthesizing') return '已核验研判依据 · ' + job.done + ' / ' + job.total + ' 组'
  return '正在读取展会线索与营业报告'
})
const originalMetricTopic = computed(() => section.value === 'metric' ? snapshot.value?.topics.find(topic =>
  topic.metrics.some(metric => metric.id === route.params.id)) : undefined)
const selectedTopic = computed(() => topics.value.find(topic =>
  section.value === 'topic' ? topic.id === route.params.id
    : section.value === 'metric' && (topic.id === originalMetricTopic.value?.id || topic.metrics.some(metric => metric.id === route.params.id))))
const selectedMetric = computed(() => {
  if (section.value !== 'metric') return undefined
  const original = originalMetricTopic.value?.metrics.find(metric => metric.id === route.params.id)
  return selectedTopic.value?.metrics.find(metric => metric.id === route.params.id ||
    (original && metric.label === researchMetricLabel(original.label)))
})
const selectedFinding = computed(() => {
  if (section.value === 'recommendation') return recommendations.value.find(item => item.id === route.params.id)
  if (section.value === 'collaboration') return collaborations.value.find(item => item.id === route.params.id)
})
const briefItems = computed(() => (snapshot.value?.findingsVersion ?? 0) >= 2 && snapshot.value ? snapshot.value.brief : recommendations.value)
const briefPreviewSize = 5
const expanded = ref(false)
watch([section, () => snapshot.value?.id], () => { expanded.value = false })
const brief = computed(() => section.value !== 'brief' ? [] :
  expanded.value ? briefItems.value : briefItems.value.slice(0, briefPreviewSize))
const detailTitle = computed(() => selectedMetric.value?.label || selectedTopic.value?.label ||
  selectedFinding.value?.title || (section.value === 'brief' ? '研发建议简报' : '洞察详情'))
const detailEvidence = computed(() => {
  const ids = new Set(selectedMetric.value?.evidenceIds || selectedTopic.value?.evidenceIds ||
    selectedFinding.value?.evidenceIds || brief.value.flatMap(item => item.evidenceIds))
  if (!selectedMetric.value) selectedTopic.value?.assessment?.evidenceIds.forEach(id => ids.add(id))
  return snapshot.value?.evidence.filter(item => ids.has(item.id))
    .sort((a, b) => a.kind === 'row' && b.kind === 'row' ? b.source.date.localeCompare(a.source.date) : 0) ?? []
})
const fileById = computed(() => new Map(snapshot.value?.files.map(file => [file.id, file])))
const previewVisible = ref(false)
const previewOpened = ref(false)
const previewError = ref('')
const previewRow = ref<{ file: ArchiveFile; blob: Blob; evidence: Extract<ResearchDashboardEvidence, { kind: 'row' }> }>()
const previewReference = ref<ReferenceSourceTarget>()
let previewVersion = 0
const previewLocate = computed<SourceLocateRequest | undefined>(() => {
  const entry = previewRow.value?.evidence
  if (!entry || !previewOpened.value) return
  const { sheet, row } = entry.source
  return { token: 1, quotes: [], locators: [], spreadsheetRow: { sheet, row } }
})

function errorMessage(cause: unknown, fallback: string) {
  const problem = cause as { message?: string; response?: { data?: { message?: string } } } | undefined
  return problem?.response?.data?.message || problem?.message || fallback
}

async function readState(version: number) {
  clearTimeout(poll)
  try {
    const { data } = await get<{ data: ResearchDashboardState }>(researchDashboardPath)
    if (version !== workspaceVersion) return
    state.value = data
    error.value = ''
  } catch (cause) {
    if (version === workspaceVersion) error.value = errorMessage(cause, '暂时无法读取研发分析，请重试。')
  } finally {
    if (version === workspaceVersion) {
      loading.value = false
      if (running.value) poll = setTimeout(() => void readState(version), 3500)
      else if (state.value.analysisScope === 'all' && hasLegacySnapshot.value && !migrationStarted && !error.value &&
        state.value.job?.state !== 'failed') {
        migrationStarted = true
        void start()
      }
    }
  }
}

async function start() {
  if (starting.value || running.value || loading.value) return
  const version = workspaceVersion
  starting.value = true
  error.value = ''
  try {
    await post(`${researchDashboardPath}/refresh`)
    if (version === workspaceVersion) await readState(version)
  } catch (cause) {
    if (version === workspaceVersion) error.value = errorMessage(cause, '无法启动研发分析，请重试。')
  } finally {
    if (version === workspaceVersion) starting.value = false
  }
}

function resetPreview() {
  previewVersion++
  previewVisible.value = false
  previewError.value = ''
  previewRow.value = undefined
  previewReference.value = undefined
}

function sourceLabel(item: ResearchDashboardEvidence) {
  if (item.kind === 'row') {
    const { source } = item
    const file = fileById.value.get(source.documentId)
    return `${file?.name || (source.kind === 'lead' ? '展会线索' : '营业报告')} · ${source.sheet} 第 ${source.row} 行`
  }
  return item.reference.knowledge_title || item.reference.knowledge_filename || (item.kind === 'meeting' ? '专家会议' : '工艺能力')
}

async function openSource(item: ResearchDashboardEvidence) {
  resetPreview()
  const version = previewVersion
  if (item.kind !== 'row') {
    const source = item.reference
    if (!source.knowledge_id) return
    previewReference.value = {
      knowledgeId: source.knowledge_id, knowledgeBaseId: source.knowledge_base_id, chunkId: source.source_chunk_id || source.id,
      title: source.knowledge_title, fileName: source.knowledge_filename, content: source.content,
      locators: source.source_locators, chunkType: source.chunk_type,
    }
    previewVisible.value = true
    return
  }
  const file = fileById.value.get(item.source.documentId)
  if (!file) {
    previewError.value = '未找到该记录对应的原表。'
    return
  }
  try {
    const blob = await getDown(`${researchDashboardPath}/source/${file.digest}`)
    if (version !== previewVersion) return
    previewRow.value = { evidence: item, file, blob }
    previewVisible.value = true
  } catch (cause) {
    if (version === previewVersion) previewError.value = errorMessage(cause, '打开保存的原表失败。')
  }
}

watch([() => auth.effectiveTenantId, () => auth.currentUserId], () => {
  loading.value = true
  starting.value = false
  error.value = ''
  state.value = { snapshot: null, job: null }
  migrationStarted = false
  resetPreview()
  void readState(++workspaceVersion)
}, { immediate: true })
watch(() => route.fullPath, async () => {
  resetPreview()
  await nextTick()
  main.value?.scrollTo(0, 0)
  main.value?.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  workspaceVersion++
  clearTimeout(poll)
  resetPreview()
})
</script>

<template>
  <main ref="main" class="ucip-page" tabindex="-1">
    <div class="ucip-workspace">
      <CustomerInsightsHeader active="research-v2" />
      <div v-if="section" class="detail-navigation">
        <RouterLink class="inline-action" :to="dashboardRoute">← 返回研发总览</RouterLink>
      </div>

      <p v-if="error" class="notice error" role="alert">
        {{ error }} <button class="inline-action" type="button" @click="readState(workspaceVersion)">重试读取</button>
      </p>
      <p v-if="state.job?.state === 'failed'" class="notice error" role="alert">
        {{ state.job.error }}
        <button class="inline-action" type="button" :disabled="starting" @click="start">重新分析</button>
      </p>
      <p v-if="loading || starting || running" class="notice" role="status">
        {{ loading ? '正在读取已发布的研发洞察…' : starting && !running ? '正在启动研发分析…' : jobStatus }}
        <template v-if="snapshot && running"> · 当前显示上一版结果</template>
      </p>

      <template v-if="!section">
        <section class="ucip-panel panel context">
          <div>
            <h2>研发洞察</h2>
            <p class="description" v-if="snapshot">{{ coverageLabel }} · {{ snapshot.counts.customers }} 家客户 · {{ snapshot.counts.leads }} 条线索 · {{ snapshot.counts.reports }} 份营业报告</p>
            <p v-else class="description">从展会线索与营业报告提取课题，由智能体查阅工艺能力和专家会议资料，提出验证建议。</p>
            <small v-if="snapshot">更新于 {{ new Date(snapshot.publishedAt).toLocaleString('zh-CN') }} · {{ snapshot.counts.undated }} 条未登记日期 · {{ snapshot.counts.unreviewed }} 条未通过原文校验</small>
          </div>
          <button class="run" :disabled="starting || running || loading" @click="start">{{ running || starting ? '分析中…' : snapshot ? '重新分析' : '启动研发研判' }}</button>
        </section>
        <p v-if="snapshot && snapshot.findingsVersion !== 3" class="notice">正在查看历史版本。重新分析后可查看智能体对各课题的能力评估与前沿信号。</p>
        <ReviewInsightsPanel :key="JSON.stringify([auth.effectiveTenantId, auth.currentUserId])" />
        <ResearchWorkbench v-if="snapshot" :snapshot="snapshot" :topics="topics" :recommendations="recommendations"
          :collaborations="collaborations" :brief="briefItems" />
      </template>

      <template v-else-if="!loading">
        <section class="ucip-panel panel detail">
          <p class="kicker">{{ section === 'topic' ? '客户需求主题' : section === 'metric' ? '客户关注指标' :
            section === 'recommendation' ? 'AI 建议' : section === 'collaboration' ? '潜在产学研合作机会' : '研发洞察' }}</p>
          <h2>{{ detailTitle }}</h2>
          <p v-if="snapshot && (selectedTopic || selectedFinding || brief.length)" class="description">
            {{ coverageLabel }} · 发布于 {{ new Date(snapshot.publishedAt).toLocaleString('zh-CN') }}
          </p>
          <template v-if="selectedTopic">
            <template v-if="selectedMetric">
              <p class="detail-stat">{{ selectedMetric.customers }} 家客户</p>
              <p>在 {{ selectedTopic.customers }} 家关注「{{ selectedTopic.label }}」的客户中，{{ selectedMetric.customers }} 家提出此项指标。每家客户在该指标下计一次。</p>
              <ul v-if="selectedMetric.targets?.length" class="metric-links">
                <li v-for="target in selectedMetric.targets" :key="target.label">{{ target.label }}</li>
              </ul>
              <RouterLink class="inline-action" :to="details('topic', selectedTopic.id)">查看所属主题</RouterLink>
            </template>
            <template v-else>
              <p class="detail-stat">{{ selectedTopic.customers }} 家客户</p>
              <p>全量资料中提出此主题的客户，按公司名称去重。</p>
              <ul v-if="selectedTopic.metrics.length" class="metric-links">
                <li v-for="metric in selectedTopic.metrics" :key="metric.id">
                  <RouterLink class="pill" :to="details('metric', metric.id)">{{ metric.label }} · {{ metric.customers }} 家</RouterLink>
                </li>
              </ul>
            </template>
          </template>
          <template v-else-if="selectedFinding">
            <p class="finding-summary">{{ selectedFinding.summary }}</p>
            <dl v-if="selectedFinding.plan" class="finding-plan">
              <div v-if="selectedFinding.plan.matchQuote"><dt>技术匹配依据</dt><dd>“{{ selectedFinding.plan.matchQuote }}”</dd></div>
              <div><dt>验证动作</dt><dd>{{ selectedFinding.plan.action }}</dd></div>
              <div><dt>预期交付</dt><dd>{{ selectedFinding.plan.deliverable }}</dd></div>
              <div><dt>适用范围与缺口</dt><dd>{{ selectedFinding.plan.constraint }}</dd></div>
            </dl>
            <p v-else>{{ selectedFinding.detail }}</p>
            <ResearchPlanActions v-if="selectedFinding.plan && snapshot" :title="selectedFinding.title" :plan="selectedFinding.plan"
              :storage-key="'research-plan:' + JSON.stringify([auth.effectiveTenantId, auth.currentUserId, snapshot.id, selectedFinding.id])" />
          </template>
          <div v-else-if="brief.length" class="brief">
            <article v-for="item in brief" :key="item.id">
              <h3>{{ item.title }}</h3>
              <p class="finding-summary">{{ item.summary }}</p>
              <template v-if="item.plan"><p>{{ item.plan.action }}</p><p><strong>拟交付</strong> {{ item.plan.deliverable }}</p></template>
              <p v-else>{{ item.detail }}</p>
              <a v-for="id in item.evidenceIds" :key="id" class="inline-action citation" :href="'#source-' + id"
                @click.prevent="main?.querySelector('#source-' + id)?.scrollIntoView({ block: 'nearest' })">
                [{{ detailEvidence.findIndex(source => source.id === id) + 1 }}]
              </a>
            </article>
            <button v-if="briefItems.length > briefPreviewSize" class="inline-action" type="button" :aria-expanded="expanded" @click="expanded = !expanded">
              {{ expanded ? '收起简报' : '展开其余 ' + (briefItems.length - briefPreviewSize) + ' 项' }}
            </button>
          </div>
          <p v-else class="empty">{{ snapshot ? '当前发布的分析中没有此条洞察。' : '尚无已发布的分析，请返回研发总览生成。' }}</p>
        </section>

        <section v-if="detailEvidence.length" class="ucip-panel panel detail sources">
          <h2>资料依据</h2>
          <p v-if="previewError" class="notice error" role="alert">{{ previewError }}</p>
          <ol>
            <li v-for="item in detailEvidence" :id="'source-' + item.id" :key="item.id">
              <small v-if="item.kind === 'row'">{{ item.source.company }} · {{ item.source.date }}</small>
              <small v-else>{{ item.kind === 'meeting' ? '专家会议' : '工艺能力' }}</small>
              <blockquote>{{ item.quote }}</blockquote>
              <button type="button" class="inline-action" @click="openSource(item)">{{ sourceLabel(item) }}</button>
            </li>
          </ol>
        </section>
      </template>
    </div>

    <t-dialog v-model:visible="previewVisible" :header="previewRow ? sourceLabel(previewRow.evidence) : '资料来源'"
      width="min(960px, 92vw)" :footer="false" destroy-on-close
      @opened="previewOpened = true" @before-close="previewOpened = false">
      <div v-if="previewVisible" class="preview">
        <DocumentPreview v-if="previewRow" :key="previewRow.evidence.id" :source-blob="previewRow.blob"
          :file-type="previewRow.file.type" :file-name="previewRow.file.name" active source-mode fill-height :locate="previewLocate" />
        <ChatReferenceSourceView v-else-if="previewReference" :target="previewReference" active />
      </div>
    </t-dialog>
  </main>
</template>

<style scoped>
h2, h3, p, dl, dd, ul, blockquote { margin: 0; }
h2, h3 { line-height: 1.25; overflow-wrap: anywhere; }
.context { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
.context small { color: var(--muted); }
.context p { margin: 6px 0; }
.run { padding: 10px 18px; border-radius: 8px; background: var(--teal); color: var(--surface); border: none; cursor: pointer; font-weight: 700; }
.kicker { font-size: 12px; font-weight: 700; }
.detail-navigation { display: flex; }
.pill, .inline-action { color: inherit; font: inherit; font-weight: 650; cursor: pointer; }
.pill { display: inline-block; padding: 8px 15px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); text-decoration: none; }
.inline-action { padding: 0; border: 0; background: transparent; color: var(--teal); text-decoration: underline; text-underline-offset: .18em; overflow-wrap: anywhere; text-align: left; }
button:disabled { opacity: .55; cursor: default; }
.pill:hover { border-color: var(--ucip-accent); }
.panel { padding: clamp(14px, 2vw, 24px); }
.kicker, .description, .empty { color: var(--muted); }
.description { max-width: 72ch; line-height: 1.65; }
.metric-links { padding: 0; list-style: none; gap: 8px; }
.empty { padding: 12px 0; line-height: 1.65; }
.notice { padding: 11px 15px; border: 1px solid var(--ucip-line); border-radius: 10px; background: var(--ucip-tint); }
.notice.error { border-color: var(--td-error-color-light); background: var(--td-error-color-light); color: var(--td-error-color-7); }
.detail { line-height: 1.7; }
.detail h2 { margin: 3px 0 10px; font-size: clamp(23px, 3vw, 32px); }
.detail-stat { margin-top: 12px; color: var(--teal); font-size: 29px; font-weight: 800; }
.metric-links { display: flex; flex-wrap: wrap; margin-top: 14px; }
.finding-summary { margin-top: 12px; font-weight: 700; }
.finding-plan { display: grid; gap: 12px; margin-top: 16px; }
.finding-plan dt { color: var(--teal); font-weight: 700; }
.brief { display: grid; gap: 16px; margin-top: 12px; }
.brief article { padding: 15px; border: 1px solid var(--border); border-radius: 14px; background: var(--ucip-paper); }
.citation { margin-right: 6px; font-size: 12px; }
.sources ol { display: grid; gap: 12px; padding-left: 26px; }
.sources li { scroll-margin: 20px; overflow-wrap: anywhere; }
.sources small { color: var(--muted); }
.sources blockquote { margin: 3px 0; padding: 8px 12px; border-left: 3px solid var(--ucip-accent); background: var(--ucip-paper); white-space: pre-wrap; }
.preview { height: min(68vh, 700px); }
</style>
