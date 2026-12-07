<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import CustomerInsightsHeader from './CustomerInsightsHeader.vue'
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

const dashboardRoute = { name: 'customerResearchDashboard' }
const details = (section: string, id?: string) => ({ name: 'customerResearchDashboardDetail', params: { section, id } })
const auth = useAuthStore()
const route = useRoute()
const state = ref<ResearchDashboardState>({ snapshot: null, job: null })
const loading = ref(true)
const starting = ref(false)
const error = ref('')
let workspaceVersion = 0
let poll: ReturnType<typeof setTimeout> | undefined

const main = ref<HTMLElement>()
const snapshot = computed(() => state.value.snapshot)
const topics = computed(() => {
  const value = snapshot.value
  return value?.topics.map(topic => ({ ...topic, metrics: normalizeResearchMetrics(topic.metrics, value.evidence) })) ?? []
})
const sharedTopics = computed(() => topics.value.filter(topic => topic.customers > 1))
const specificSignals = computed(() => topics.value.filter(topic => topic.customers === 1 &&
  topic.metrics.some(metric => metric.targets?.some(target => /\d\s*(?:%|°|[μµu]m|nm|mm|℃|sccm|Pa|keV)/i.test(target.label)))).slice(0, 4))
const primary = computed(() => sharedTopics.value[0])
const sharedMetrics = computed(() => primary.value?.metrics.filter(metric => metric.customers > 1).slice(0, 4) ?? [])
const topicScale = computed(() => Math.max(1, ...sharedTopics.value.map(topic => topic.customers)))
const recommendations = computed(() => snapshot.value?.findingsVersion === 2 ? snapshot.value.recommendations : researchVerificationPlans(sharedTopics.value))
const collaborations = computed(() => {
  const value = snapshot.value
  if (!value) return []
  return value.findingsVersion === 2 ? value.collaborations : archivedResearchCollaborations(value, sharedTopics.value)
})
const section = computed(() => route.params.section)
const running = computed(() => state.value.job?.state === 'running')
const jobStatus = computed(() => {
  const job = state.value.job
  if (job?.phase === 'extracting') return `正在提取技术需求 · ${job.done} / ${job.total} 批`
  if (job?.phase === 'retrieving') return '正在检索专家会议与工艺能力资料'
  if (job?.phase === 'synthesizing') return '正在综合证据并生成研发建议'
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
const briefItems = computed(() => snapshot.value?.findingsVersion === 2 ? snapshot.value.brief : recommendations.value)
const brief = computed(() => section.value === 'brief' ? briefItems.value : [])
const detailTitle = computed(() => selectedMetric.value?.label || selectedTopic.value?.label ||
  selectedFinding.value?.title || (section.value === 'brief' ? '研发建议简报' : '洞察详情'))
const detailEvidence = computed(() => {
  const ids = new Set(selectedMetric.value?.evidenceIds || selectedTopic.value?.evidenceIds ||
    selectedFinding.value?.evidenceIds || brief.value.flatMap(item => item.evidenceIds))
  return snapshot.value?.evidence.filter(item => ids.has(item.id))
    .sort((a, b) => a.kind === 'row' && b.kind === 'row' ? b.source.date.localeCompare(a.source.date) : 0) ?? []
})
const statistics = computed(() => [
  { title: '记录客户', value: snapshot.value?.counts.customers ?? '—' },
  { title: '营业报告', value: snapshot.value?.counts.reports ?? '—' },
  { title: '多客户主题', value: snapshot.value ? sharedTopics.value.length : '—' },
])

const fileById = computed(() => new Map(snapshot.value?.files.map(file => [file.id, file])))
const previewVisible = ref(false)
const previewError = ref('')
const previewRow = ref<{ file: ArchiveFile; blob: Blob; evidence: Extract<ResearchDashboardEvidence, { kind: 'row' }> }>()
const previewReference = ref<ReferenceSourceTarget>()
let previewVersion = 0
const previewLocate = computed<SourceLocateRequest | undefined>(() => {
  const entry = previewRow.value?.evidence
  if (!entry) return
  const { sheet, row, company } = entry.source
  return {
    token: 1, quotes: [entry.quote],
    locators: [{ type: 'sheet', mapping: 'exact', sheet, row_start: row, row_end: row, quote: company }],
  }
})

const growthLabel = (value: number | null) => value === null ? '—' : `${value > 0 ? '↑' : value < 0 ? '↓' : ''}${Math.abs(value)}%`
const growthNote = computed(() => {
  if (snapshot.value?.counts.unreviewed) return '部分资料未通过引用校验，暂不计算环比。'
  if (!snapshot.value?.period.comparable) return '前90天的资料覆盖不足'
  return '前90天无该主题客户基数'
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
        <section class="ucip-cover dashboard-cover" aria-labelledby="analysis-title">
          <div>
            <h2 id="analysis-title">研发需求观察</h2>
            <p v-if="snapshot">截至最近资料记录的 90 天 · {{ snapshot.period.start }} 至 {{ snapshot.period.end }}</p>
            <p v-else>按资料最近记录日回看 90 天，汇总共性需求和验证机会。</p>
            <RouterLink v-if="briefItems.length" class="ucip-cover-action" :to="details('brief')">查看研发建议简报</RouterLink>
            <button v-else class="ucip-cover-action" type="button" :disabled="loading || starting || running" @click="start">
              生成研发建议简报
            </button>
          </div>
          <dl class="ucip-cover-stats">
            <div v-for="stat in statistics" :key="stat.title"><dt>{{ stat.title }}</dt><dd>{{ stat.value }}</dd></div>
          </dl>
        </section>

        <section class="ucip-panel panel analysis" aria-label="研发需求指标">
          <div class="highlights">
            <RouterLink v-if="snapshot && primary" class="feature tile" :to="details('topic', primary.id)">
              <small>客户覆盖最多</small>
              <h3>{{ primary.label }}{{ primary.growth !== null && primary.growth > 0 ? '需求增长' : '' }}</h3>
              <p>查看客户关注点和原始记录</p>
              <div class="feature-result">
                <strong>{{ primary.customers }} 家</strong>
                <span v-if="primary.growth !== null">前期 {{ primary.priorCustomers }} 家 · {{ growthLabel(primary.growth) }}</span>
              </div>
            </RouterLink>
            <div v-else class="feature tile">
              <h3>{{ snapshot ? '暂无可汇总的研发主题' : '研发需求主题' }}</h3>
              <p>{{ snapshot ? '所选资料窗口内未提取到可归属客户的技术需求。' : '生成分析后可查看技术热点和原始记录。' }}</p>
              <div class="feature-result"><strong>—</strong><span>90天趋势</span></div>
            </div>
            <section v-if="sharedTopics.length" class="topic-chart" aria-labelledby="shared-topic-title">
              <h3 id="shared-topic-title">多客户研发主题</h3>
              <p>按公司去重，点击主题查看需求和原文。</p>
              <div class="topic-scale" aria-hidden="true"><span>0</span><span>{{ topicScale }} 家</span></div>
              <ul>
                <li v-for="topic in sharedTopics.slice(0, 8)" :key="topic.id">
                  <RouterLink class="topic-bar" :to="details('topic', topic.id)">
                    <strong>{{ topic.label }}</strong><b>{{ topic.customers }} 家</b>
                    <span aria-hidden="true" class="topic-track"><i :style="{ width: `${100 * topic.customers / topicScale}%` }" /></span>
                  </RouterLink>
                </li>
              </ul>
            </section>
          </div>
          <div v-if="sharedMetrics.length" class="common-metrics">
            <h3>{{ primary?.label }}的共性指标</h3>
            <ul><li v-for="metric in sharedMetrics" :key="metric.id">
              <RouterLink class="pill" :to="details('metric', metric.id)">{{ metric.label }} <strong>{{ metric.customers }} 家</strong></RouterLink>
            </li></ul>
          </div>

          <footer v-if="snapshot" class="analysis-footer">
            <p>
              <template v-if="snapshot.counts.customers">
                统计窗口 {{ snapshot.period.start }} 至 {{ snapshot.period.end }}（截至资料最近记录日）
                · {{ snapshot.counts.leads }} 条展会线索
              </template>
              <template v-else>当前资料暂无可用于统计的记录日期</template>
              <template v-if="snapshot.counts.undated"> · {{ snapshot.counts.undated }} 条无有效日期记录未计入</template>
              <template v-if="snapshot.counts.unreviewed"> · 两期共 {{ snapshot.counts.unreviewed }} 条记录未通过引用校验</template>
            </p>
            <button type="button" class="inline-action" :disabled="starting || running" @click="start">重新分析</button>
          </footer>
        </section>

        <div class="panels">
          <section class="ucip-panel panel findings" aria-labelledby="recommendations-title">
            <header class="panel-heading">
              <div><h2 id="recommendations-title">研发验证建议</h2></div>
            </header>
            <ul v-if="recommendations.length">
              <li v-for="item in recommendations" :key="item.id">
                <RouterLink :to="details('recommendation', item.id)" class="finding">
                  <span class="check" aria-hidden="true">✓</span>
                  <div><h3>{{ item.title }}</h3><p>{{ item.summary }}</p><p v-if="item.plan"><strong>拟交付</strong> {{ item.plan.deliverable }}</p></div>
                </RouterLink>
              </li>
            </ul>
            <p v-else class="empty">{{ snapshot ? '现有资料暂未形成可引用的研发建议。' : '分析完成后将在此列出研发建议。' }}</p>
          </section>

          <section class="ucip-panel panel findings" aria-labelledby="collaborations-title">
            <header class="panel-heading">
              <div><h2 id="collaborations-title">潜在产学研合作机会</h2></div>
            </header>
            <ul v-if="collaborations.length">
              <li v-for="item in collaborations" :key="item.id">
                <RouterLink :to="details('collaboration', item.id)" class="finding">
                  <div><h3>{{ item.title }}</h3><p>{{ item.summary }}</p><p v-if="item.plan"><strong>拟合作验证</strong> {{ item.plan.action }}</p></div>
                  <span class="collaboration-tag">候选合作</span>
                </RouterLink>
              </li>
            </ul>
            <p v-else class="empty">{{ snapshot && snapshot.findingsVersion !== 2 ? '重新分析后将按客户课题与会议原文核对合作方向。' : snapshot ? '暂未找到客户需求与会议研究方向直接对应的合作机会。' : '分析完成后将在此列出有资料依据的合作机会。' }}</p>
            <p v-if="snapshot?.topics.length && snapshot.lookup !== 'complete'" class="empty">
              {{ snapshot.lookup === 'partial' ? '部分专家会议或工艺能力资料未能检索。' : '专家会议与工艺能力资料暂不可检索。' }}
            </p>
          </section>
        </div>

        <section v-if="sharedTopics.length > 8" class="ucip-panel panel findings">
          <div class="panel-heading"><h2>更多多客户主题</h2></div>
          <ul class="topic-links">
            <li v-for="topic in sharedTopics.slice(8)" :key="topic.id">
              <RouterLink :to="details('topic', topic.id)" class="finding">
                <h3>{{ topic.label }}</h3><span class="collaboration-tag">{{ topic.customers }} 家客户</span>
              </RouterLink>
            </li>
          </ul>
        </section>
        <details v-if="specificSignals.length" class="ucip-panel panel findings">
          <summary>单客户验证线索 · {{ specificSignals.length }} 项</summary>
          <ul class="topic-links">
            <li v-for="topic in specificSignals" :key="topic.id">
              <RouterLink :to="details('topic', topic.id)" class="finding">
                <div><h3>{{ topic.label }}</h3><p>{{ topic.metrics.flatMap(metric => metric.targets ?? []).find(target => /\d/.test(target.label))?.label }}</p></div>
              </RouterLink>
            </li>
          </ul>
        </details>
      </template>

      <template v-else-if="!loading">
        <section class="ucip-panel panel detail">
          <p class="kicker">{{ section === 'topic' ? '客户需求主题' : section === 'metric' ? '客户关注指标' :
            section === 'recommendation' ? 'AI 建议' : section === 'collaboration' ? '潜在产学研合作机会' : '研发洞察2.0' }}</p>
          <h2>{{ detailTitle }}</h2>
          <p v-if="snapshot && (selectedTopic || selectedFinding || brief.length)" class="description">
            资料窗口 {{ snapshot.period.start }} 至 {{ snapshot.period.end }} · 发布于 {{ new Date(snapshot.publishedAt).toLocaleString('zh-CN') }}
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
              <p>当期按公司名称去重。
                {{ selectedTopic.growth === null ? growthNote : `前90天有 ${selectedTopic.priorCustomers} 家客户，环比 ${growthLabel(selectedTopic.growth)}。` }}
              </p>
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
      width="min(960px, 92vw)" :footer="false" destroy-on-close>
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
.dashboard-cover .ucip-cover-action { display: inline-flex; align-items: center; margin-top: 16px; }
.dashboard-cover p { max-width: 58ch; }
.kicker { font-size: 12px; font-weight: 700; }
.detail-navigation { display: flex; }
.pill, .inline-action { color: inherit; font: inherit; font-weight: 650; cursor: pointer; }
.pill { display: inline-block; padding: 8px 15px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); text-decoration: none; }
.inline-action { padding: 0; border: 0; background: transparent; color: var(--teal); text-decoration: underline; text-underline-offset: .18em; overflow-wrap: anywhere; text-align: left; }
button:disabled { opacity: .55; cursor: default; }
.pill:hover:not(:disabled), a.tile:hover, a.finding:hover { border-color: var(--ucip-accent); }
.panel { padding: clamp(14px, 2vw, 24px); }
.kicker, .description, .empty { color: var(--muted); }
.description { max-width: 72ch; line-height: 1.65; }
.highlights { display: grid; grid-template-columns: minmax(0, 0.78fr) minmax(0, 1.32fr); gap: 16px; }
.tile { display: flex; flex-direction: column; min-height: 205px; padding: clamp(18px, 2.5vw, 32px); border: 1px solid var(--border); border-radius: 14px; color: inherit; text-decoration: none; }
.feature { color: var(--ink); background: linear-gradient(145deg, var(--ucip-tint), var(--ucip-paper)); }
.feature:only-child { grid-column: 1 / -1; }
.feature small { margin-bottom: 14px; color: var(--teal); font-size: 12px; }
.feature h3 { font-size: clamp(20px, 2.5vw, 29px); }
.feature p { margin: 8px 0 18px; color: var(--muted); }
.feature-result { display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: 6px; margin-top: auto; }
.feature-result strong { font-size: clamp(34px, 5.2vw, 62px); line-height: 1; letter-spacing: -.045em; color: var(--teal); }
.feature-result span, .panel-tag, .collaboration-tag { border-radius: 999px; padding: 5px 10px; font-size: 11px; font-weight: 700; }
.feature-result span { background: var(--surface); }
.topic-chart { min-width: 0; padding: 14px clamp(12px, 2vw, 22px); border: 1px solid var(--ucip-line); border-radius: 14px; }
.topic-chart p { margin-top: 5px; color: var(--muted); font-size: 12px; }
.topic-chart ul, .common-metrics ul { list-style: none; padding: 0; }
.topic-scale { display: flex; justify-content: space-between; margin: 15px 0 4px; color: var(--muted); font-size: 11px; }
.topic-bar { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 3px 12px; padding: 6px 0; color: var(--ink); text-decoration: none; font-size: 13px; }
.topic-bar:hover { color: var(--teal); }
.topic-bar strong { overflow-wrap: anywhere; }
.topic-bar b { color: var(--teal); font-variant-numeric: tabular-nums; }
.topic-track { grid-column: 1 / -1; height: 7px; border-inline-start: 1px solid var(--muted); background: var(--ucip-line); }
.topic-track i { display: block; height: 100%; background: light-dark(#20796e, #62bfb0); border-radius: 0 3px 3px 0; }
.common-metrics { margin-top: 16px; }
.common-metrics ul { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 9px; }
.common-metrics .pill { padding: 6px 10px; font-size: 13px; }
.common-metrics strong { color: var(--teal); margin-inline-start: 4px; }
.analysis-footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-top: 12px; font-size: 12px; color: var(--muted); }
.panels { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: stretch; }
.panel-heading { display: flex; flex-wrap: wrap; align-items: start; justify-content: space-between; gap: 8px; margin-bottom: 14px; }
.panel-heading h2 { font-size: clamp(18px, 2.15vw, 26px); }
.panel-tag { background: var(--ucip-tint); color: var(--ucip-accent); }
.findings ul, .metric-links { display: grid; gap: 10px; padding: 0; list-style: none; }
.finding { display: flex; align-items: center; gap: 12px; min-height: 64px; padding: 12px 14px; border: 1px solid var(--border); border-radius: 15px; background: var(--ucip-paper); color: inherit; text-decoration: none; }
.finding h3 { margin: 0 0 3px; font-size: 17px; }
.finding p { color: var(--muted); font-size: 13px; line-height: 1.45; }
.check { display: grid; flex: 0 0 27px; height: 27px; place-items: center; border-radius: 50%; background: var(--ucip-tint); color: var(--ucip-accent); font-weight: 800; }
.collaboration-tag { flex: none; margin-left: auto; background: var(--ucip-tint); color: var(--ucip-accent); }
.empty { padding: 12px 0; line-height: 1.65; }
.topic-links { grid-template-columns: repeat(auto-fit, minmax(min(210px, 100%), 1fr)); }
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
@container ucip (max-width: 1100px) {
  .feature-result span { padding: 4px 7px; }
  .highlights { gap: 9px; }
  .tile { min-height: 188px; }
}
@container ucip (max-width: 850px) {
  .highlights { grid-template-columns: 1fr; }
  .feature { grid-column: 1 / -1; min-height: 148px; }
  .panels { grid-template-columns: 1fr; }
}
</style>
