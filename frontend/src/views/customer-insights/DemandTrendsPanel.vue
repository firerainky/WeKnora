<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import DemandMonthlyChart from './DemandMonthlyChart.vue'
import { demandStatus, firstTrendDate, firstTrendLabelDate, monthlyDemandTrend, rankTrends, trendActivity, trendDimensions, trendObservations, type TrendDemand, type TrendDimension, type TrendFilter, type TrendSource, type TrendState } from './demandTrends'

const props = defineProps<{ state: TrendState; loading: boolean; starting: boolean; error: string; leadCount: number | null }>()
const emit = defineEmits<{ start: []; source: [source: TrendSource] }>()
const source = ref<TrendFilter>('all')
const month = ref('')
const selection = ref<{ dimension: TrendDimension; key: string }>()
const list = ref<'confirmed' | 'progress' | 'interest' | 'review' | 'mentions'>('confirmed')
const reviewReason = ref<'all' | 'customer' | 'duplicate'>('all')
const detailPanel = ref<HTMLElement>()
const limit = ref(20)
const sourceOptions = [{ value: 'all', label: '全部来源' }, { value: 'lead', label: '展会线索' }, { value: 'report', label: '营业报告' }] as const
const snapshot = computed(() => props.state.snapshot)
const demands = computed(() => snapshot.value?.demands ?? [])
const firstDates = computed(() => new Map(demands.value.map(demand => [demand.id, firstTrendDate(demand)])))
const status = computed(() => new Map(demands.value.map(demand => [demand.id, demandStatus(demand, source.value)])))

function observations(demand: TrendDemand) {
  return trendObservations(demand, source.value, month.value)
}

function countMonths(dates: string[]) {
  const counts = new Map<string, number>()
  for (const date of dates) {
    const key = date.slice(0, 7)
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const months = [...counts.keys()].sort()
  if (!months.length) return []
  const date = new Date(`${months[months.length - 1]}-01T00:00:00Z`)
  const result: { month: string; count: number }[] = []
  for (let key = months[months.length - 1]; key >= months[0] && result.length < 24; key = date.toISOString().slice(0, 7)) {
    result.push({ month: key, count: counts.get(key) ?? 0 })
    date.setUTCMonth(date.getUTCMonth() - 1)
  }
  return result
}
const allConfirmed = computed(() => demands.value.filter(demand => status.value.get(demand.id) === 'confirmed'))
const monthly = computed(() => monthlyDemandTrend(demands.value, source.value, snapshot.value?.coverage))
const monthOptions = computed(() => [...monthly.value].reverse().map(item => item.month))
const activity = computed(() => new Map(allConfirmed.value.map(demand =>
  [demand.id, trendActivity(demand, source.value, month.value, firstDates.value.get(demand.id))])))
const confirmed = computed(() => month.value ? allConfirmed.value.filter(demand => activity.value.get(demand.id) === 'new') : allConfirmed.value)
const progressed = computed(() => allConfirmed.value.filter(demand => activity.value.get(demand.id) === 'progress'))
const periodDemands = computed(() => demands.value.filter(demand => observations(demand).length))
const interest = computed(() => periodDemands.value.filter(demand => demandStatus({ ...demand, observations: observations(demand) }, 'all') === 'interest'))
const review = computed(() => periodDemands.value.filter(demand => status.value.get(demand.id) === 'review'))
const reviewRows = computed(() => review.value.filter(demand => reviewReason.value === 'all' ||
  (reviewReason.value === 'customer' ? !demand.customerId : !!demand.customerId)))
const mentions = computed(() => (snapshot.value?.processMentions ?? []).filter(({ source: row }) =>
  (source.value === 'all' || row.kind === source.value) && (!month.value || row.date.slice(0, 7) === month.value)))
const selectedMonth = computed(() => monthly.value.find(item => item.month === month.value))
const rankings = computed(() => trendDimensions.filter(({ key }) => key !== 'applications' || demands.value.some(demand =>
  demand.observations.some(item => item.applications.length))).map(({ key, title }) => ({ key, title, rows: rankTrends(confirmed.value, source.value, key, month.value) })))
const selected = computed(() => rankings.value.find(ranking => ranking.key === selection.value?.dimension)?.rows
  .find(row => row.key === selection.value?.key))
const selectedMonthly = computed(() => {
  const filter = selection.value
  if (!filter) return []
  const row = rankTrends(allConfirmed.value, source.value, filter.dimension).find(item => item.key === filter.key)
  return countMonths(row?.demands.map(demand => firstTrendLabelDate(demand, filter.dimension, filter.key, source.value)) ?? [])
})
const selectedMonthMax = computed(() => Math.max(1, ...selectedMonthly.value.map(row => row.count)))
const details = computed(() => list.value === 'review' ? reviewRows.value : list.value === 'interest' ? interest.value
  : list.value === 'progress' ? progressed.value : selected.value?.demands ?? confirmed.value)
const customerCount = computed(() => new Set(confirmed.value.map(demand => demand.customerId)).size)

function selectRanking(dimension: TrendDimension, key: string) {
  list.value = 'confirmed'
  selection.value = selection.value?.dimension === dimension && selection.value.key === key ? undefined : { dimension, key }
  if (selection.value) detailPanel.value?.scrollIntoView({ block: 'start' })
}

function selectMonth(value: string) {
  month.value = month.value === value ? '' : value
}

function title(demand: TrendDemand) {
  const items = observations(demand)
  return (items.find(item => item.stage === 'confirmed') || items[0])?.title
}

watch([source, snapshot], () => { month.value = '' })
watch([source, month, snapshot], () => { selection.value = undefined; list.value = 'confirmed'; reviewReason.value = 'all'; limit.value = 20 })
watch([selection, list, reviewReason], () => { limit.value = 20 })
</script>

<template>
  <section class="ucip-cover trends-cover">
    <div>
      <h2>需求趋势分析</h2>
      <p v-if="snapshot">{{ snapshot.leadRows }} 条展会线索 · {{ snapshot.reportRows }} 条营业报告 · 发布于 {{ new Date(snapshot.publishedAt).toLocaleString('zh-CN') }}</p>
      <p v-else-if="leadCount !== null">展会线索客户数 {{ leadCount }}</p>
      <p v-else>分析展会线索和 UCH 营业报告中的客户需求。</p>
      <t-button class="ucip-cover-action" :loading="starting" :disabled="state.job?.state === 'running'" @click="emit('start')">{{ snapshot ? '重新分析' : '生成趋势分析' }}</t-button>
    </div>
  </section>
  <p v-if="error" class="ucip-panel panel" role="alert">{{ error }}</p>
  <p v-if="state.job?.state === 'running'" class="ucip-panel panel muted" role="status">{{ state.job.total ? `正在分析 · ${state.job.done} / ${state.job.total}` : '正在读取源资料…' }}</p>
  <p v-if="state.job?.state === 'failed'" class="ucip-panel panel" role="alert">{{ state.job.error }}</p>
  <p v-if="!snapshot && loading" class="ucip-panel panel muted" role="status">正在读取已发布分析…</p>

  <template v-if="snapshot">
    <section class="ucip-panel panel">
      <div class="row filters">
        <label>资料来源 <select v-model="source"><option v-for="option in sourceOptions" :key="option.value" :value="option.value">{{ option.label }}</option></select></label>
        <label>统计月份 <select v-model="month"><option value="">全部月份</option><option v-for="item in monthOptions" :key="item" :value="item">{{ item }}</option></select></label>
      </div>
      <dl class="stats">
        <div><dt>{{ month ? '当月新增需求数' : '明确需求数' }}</dt><dd>{{ confirmed.length }}</dd></div>
        <div><dt>涉及客户</dt><dd>{{ customerCount }}</dd></div>
        <div><dt>有进展的需求</dt><dd>{{ progressed.length }}</dd></div>
        <div><dt>待确认</dt><dd>{{ review.length }}</dd></div>
      </dl>
      <p class="muted" v-if="selectedMonth?.records === 0">该来源在本月没有资料覆盖。</p>
      <p class="muted" v-else-if="selectedMonth?.records != null">本月 {{ selectedMonth.records }} 条资料，{{ selectedMonth.skipped }} 条待处理。<template v-if="source === 'all'">展会线索 {{ selectedMonth.leads }} 条，营业报告 {{ selectedMonth.reports }} 条。</template></p>
      <p class="muted">新增按跨来源首次明确的日期计数。进展按后续记录的日期计数；按月柱形比较时，同一需求当月最多计一次。</p>
    </section>

    <DemandMonthlyChart :rows="monthly" :selected="month" @select="selectMonth" />
    <details v-if="snapshot.skippedSources?.length" class="ucip-panel source-coverage">
      <summary>资料覆盖 · {{ snapshot.leadRows + snapshot.reportRows - snapshot.skippedSources.length }} / {{ snapshot.leadRows + snapshot.reportRows }} 条已分析，{{ snapshot.skippedSources.length }} 条待处理</summary>
      <ul><li v-for="item in snapshot.skippedSources" :key="item.id">
        <button class="link" type="button" @click="emit('source', item)">{{ snapshot.files.find(file => file.id === item.documentId)?.name || item.kind }} · {{ item.sheet }} 第 {{ item.row }} 行</button>
      </li></ul>
    </details>

    <div class="rankings">
      <section v-for="ranking in rankings" :key="ranking.key" class="ucip-panel panel">
        <h2>{{ ranking.title }}</h2>
        <p v-if="!ranking.rows.length" class="muted">暂无明确数据。</p>
        <button v-for="item in ranking.rows.slice(0, 8)" :key="item.key" class="rank" type="button" :aria-pressed="selection?.dimension === ranking.key && selection.key === item.key" @click="selectRanking(ranking.key, item.key)">
          <strong>{{ item.label }}</strong><span>{{ item.customers.size }} 家 · {{ item.demands.length }} 条</span>
          <span class="rank-track" aria-hidden="true"><i :style="{ width: `${100 * item.customers.size / Math.max(1, ranking.rows[0].customers.size)}%` }" /></span>
        </button>
      </section>
    </div>

    <section ref="detailPanel" class="ucip-panel panel">
      <div class="row">
        <h2>{{ list === 'confirmed' && selected ? selected.label : '需求明细' }}</h2>
        <div class="list-tabs">
          <button type="button" :aria-pressed="list === 'confirmed'" @click="list = 'confirmed'; selection = undefined">{{ month ? '新增需求' : '明确需求' }} {{ confirmed.length }}</button>
          <button type="button" :aria-pressed="list === 'progress'" @click="list = 'progress'; selection = undefined">有进展 {{ progressed.length }}</button>
          <button type="button" :aria-pressed="list === 'interest'" @click="list = 'interest'; selection = undefined">初步兴趣 {{ interest.length }}</button>
          <button type="button" :aria-pressed="list === 'review'" @click="list = 'review'; selection = undefined">待确认 {{ review.length }}</button>
          <button v-if="snapshot.processMentions" type="button" :aria-pressed="list === 'mentions'" @click="list = 'mentions'; selection = undefined">仅登记工艺 {{ mentions.length }}</button>
        </div>
      </div>
      <label v-if="list === 'review'" class="review-filter">待确认原因 <select v-model="reviewReason">
        <option value="all">全部</option><option value="customer">客户归属</option><option value="duplicate">可能与现有需求重复</option>
      </select></label>
      <div v-if="selected && selectedMonthly.length" class="label-history">
        <p class="muted">每月首次明确涉及「{{ selected.label }}」的需求数</p>
        <div class="months">
          <div v-for="item in selectedMonthly" :key="item.month" class="month">
            <span>{{ item.month }}</span><meter min="0" :max="selectedMonthMax" :value="item.count" :aria-label="`${item.month} 需求数`" /><strong>{{ item.count }}</strong>
          </div>
        </div>
      </div>
      <template v-if="list === 'mentions'">
        <p class="muted">原表登记了工艺，同一条记录中未提取到明确需求或初步兴趣。</p>
        <p v-if="!mentions.length" class="muted">当前筛选下暂无记录。</p>
        <article v-for="item in mentions.slice(0, limit)" :key="item.source.id" class="demand">
          <strong>{{ item.processes.join('、') }}</strong> · {{ item.source.company }} · {{ item.source.date || '日期未填写' }}
          <button class="link" type="button" @click="emit('source', item.source)">{{ item.source.kind === 'lead' ? '展会线索' : '营业报告' }} · {{ item.source.sheet }} 第 {{ item.source.row }} 行</button>
        </article>
        <t-button v-if="limit < mentions.length" variant="text" @click="limit += 20">显示更多（共 {{ mentions.length }} 条）</t-button>
      </template>
      <template v-else>
        <p v-if="!details.length" class="muted">当前筛选下暂无记录。</p>
        <details v-for="demand in details.slice(0, limit)" :key="demand.id" class="demand">
        <summary><strong>{{ title(demand) }}</strong> · {{ demand.customer || '归属待确认' }}<span v-if="firstDates.get(demand.id)"> · 首次明确 {{ firstDates.get(demand.id) }}</span></summary>
        <p v-if="!demand.customerId || demand.needsReview" class="muted">{{ !demand.customerId ? '客户归属待确认' : '是否与已有需求重复待确认' }}</p>
        <article v-for="item in observations(demand)" :key="item.id" class="evidence">
          <button class="link" type="button" @click="emit('source', item.source)">{{ item.source.kind === 'lead' ? '展会线索' : '营业报告' }} · {{ item.source.sheet }} 第 {{ item.source.row }} 行</button>
          <span class="muted"> {{ item.source.date || '日期未填写' }}</span>
          <p>{{ item.quote }}</p>
          <p v-if="item.progress" class="muted">进展 · {{ item.progress }}</p>
          <p v-if="item.customerQuote && item.customerQuote !== item.quote" class="muted">归属依据 · {{ item.customerQuote }}</p>
          <p v-if="item.products.length || item.applications.length" class="muted">{{ [...item.products, ...item.applications].join(' · ') }}</p>
          <p v-for="[key, labels] in [['材料', item.materials], ['工艺', item.processes]] as const" v-show="labels.length" :key="key" class="muted">{{ key }} · {{ labels.map(label => `${label.name}${label.role ? `（${label.role}）` : ''}${label.status === 'option' ? '〔备选〕' : ''}`).join('、') }}</p>
        </article>
        </details>
        <t-button v-if="limit < details.length" variant="text" @click="limit += 20">显示更多（共 {{ details.length }} 条）</t-button>
      </template>
    </section>
  </template>
</template>

<style scoped>
.panel { padding: clamp(14px, 2vw, 24px); }
.trends-cover { padding: clamp(17px, 2.5vw, 30px); }
.trends-cover > div:only-child { display: flex; flex-wrap: wrap; align-items: center; column-gap: 18px; row-gap: 4px; grid-column: 1 / -1; }
.trends-cover h2, .trends-cover p, .trends-cover .ucip-cover-action { margin: 0; }
.trends-cover .ucip-cover-action { margin-inline-start: auto; }
.source-coverage { padding: 12px 18px; color: var(--muted); font-size: 13px; }
.source-coverage summary { cursor: pointer; }
h2 { margin: 0 0 8px; font-size: 20px; }
p { margin: 6px 0; }
.muted { color: var(--td-text-color-secondary); }
.row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.row { flex-wrap: wrap; }
.filters { justify-content: flex-start; }
.filters select { margin-left: 4px; }
.review-filter { display: inline-flex; gap: 6px; align-items: center; margin: 8px 0; }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(120px, 100%), 1fr)); gap: 12px; }
.stats div { padding: 12px 14px; border-top: 2px solid var(--ucip-accent); border-radius: 8px; background: var(--ucip-paper); }
.stats dd { margin: 2px 0; color: var(--ucip-accent); font-size: 32px; font-weight: 700; font-variant-numeric: tabular-nums; }
.rankings { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 290px), 1fr)); gap: 16px; }
.rank, .month, .list-tabs button, select { padding: 6px 9px; border: 1px solid var(--ucip-line); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; }
.rank, .list-tabs button { cursor: pointer; }
.rank { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px 8px; width: 100%; margin-top: 6px; padding: 8px 10px; border-color: transparent; text-align: left; font-size: 13px; }
.rank:hover { border-color: var(--ucip-line); }
.rank strong { overflow-wrap: anywhere; }
.rank span { white-space: nowrap; }
.rank-track { display: block; grid-column: 1 / -1; height: 4px; background: var(--ucip-line); border-radius: 4px; }
.rank-track i { display: block; height: 100%; border-radius: inherit; background: var(--ucip-accent); }
[aria-pressed='true'] { border-color: var(--ucip-line); background: var(--ucip-tint); color: var(--ucip-accent); }
.months { display: grid; gap: 4px; max-height: 290px; overflow: auto; }
.month { display: grid; grid-template-columns: 5em 1fr 3ch; align-items: center; gap: 8px; }
.month meter { width: 100%; accent-color: var(--ucip-accent); }
.month meter::-webkit-meter-optimum-value { background: var(--ucip-accent); }
.label-history { margin: 8px 0 16px; }
.list-tabs { display: flex; gap: 6px; flex-wrap: wrap; }
.demand { padding: 9px 0; border-top: 1px solid var(--ucip-line); overflow-wrap: anywhere; }
.demand summary { cursor: pointer; }
.evidence { margin: 10px 0 0 12px; }
.link { border: 0; padding: 0; background: transparent; color: var(--ucip-accent); cursor: pointer; text-align: left; }
.link:hover { text-decoration: underline; }
</style>
