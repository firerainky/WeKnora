<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { demandStatus, firstTrendDate, firstTrendLabelDate, rankTrends, trendDimensions, type TrendDemand, type TrendDimension, type TrendFilter, type TrendSource, type TrendState } from './demandTrends'

const props = defineProps<{ state: TrendState; loading: boolean; starting: boolean; error: string; leadCount: number | null }>()
const emit = defineEmits<{ start: []; source: [source: TrendSource] }>()
const source = ref<TrendFilter>('all')
const month = ref('')
const selection = ref<{ dimension: TrendDimension; key: string }>()
const list = ref<'confirmed' | 'interest' | 'review'>('confirmed')
const detailPanel = ref<HTMLElement>()
const limit = ref(20)
const sourceOptions = [{ value: 'all', label: '全部来源' }, { value: 'lead', label: '展会线索' }, { value: 'report', label: '营业报告' }] as const
const snapshot = computed(() => props.state.snapshot)
const demands = computed(() => snapshot.value?.demands ?? [])
const firstDates = computed(() => new Map(demands.value.map(demand => [demand.id, firstTrendDate(demand)])))
const status = computed(() => new Map(demands.value.map(demand => [demand.id, demandStatus(demand, source.value)])))

function observations(demand: TrendDemand) {
  return demand.observations.filter(item => source.value === 'all' || item.source.kind === source.value)
}

function demandMonth(demand: TrendDemand) {
  const date = firstDates.value.get(demand.id) || observations(demand).map(item => item.source.date).filter(Boolean).sort()[0]
  return date?.slice(0, 7) ?? ''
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
const monthly = computed(() => countMonths(allConfirmed.value.map(demand => firstDates.value.get(demand.id) ?? '')))
const monthMax = computed(() => Math.max(1, ...monthly.value.map(row => row.count)))
const monthOptions = computed(() => [...new Set([...monthly.value.map(item => item.month), ...demands.value
  .filter(demand => status.value.get(demand.id) !== 'hidden').map(demandMonth).filter(Boolean)])].sort().reverse())
const periodDemands = computed(() => demands.value.filter(demand => !month.value || demandMonth(demand) === month.value))
const confirmed = computed(() => periodDemands.value.filter(demand => status.value.get(demand.id) === 'confirmed'))
const interest = computed(() => periodDemands.value.filter(demand => status.value.get(demand.id) === 'interest'))
const review = computed(() => periodDemands.value.filter(demand => status.value.get(demand.id) === 'review'))
const rankings = computed(() => trendDimensions.map(({ key, title }) => ({ key, title, rows: rankTrends(confirmed.value, source.value, key) })))
const selected = computed(() => rankings.value.find(ranking => ranking.key === selection.value?.dimension)?.rows
  .find(row => row.key === selection.value?.key))
const selectedMonthly = computed(() => {
  const filter = selection.value
  if (!filter) return []
  const row = rankTrends(allConfirmed.value, source.value, filter.dimension).find(item => item.key === filter.key)
  return countMonths(row?.demands.map(demand => firstTrendLabelDate(demand, filter.dimension, filter.key)) ?? [])
})
const selectedMonthMax = computed(() => Math.max(1, ...selectedMonthly.value.map(row => row.count)))
const details = computed(() => list.value === 'review' ? review.value : list.value === 'interest' ? interest.value : selected.value?.demands ?? confirmed.value)
const customerCount = computed(() => new Set(confirmed.value.map(demand => demand.customerId)).size)
const undated = computed(() => confirmed.value.filter(demand => !firstDates.value.get(demand.id)).length)

function selectRanking(dimension: TrendDimension, key: string) {
  list.value = 'confirmed'
  selection.value = selection.value?.dimension === dimension && selection.value.key === key ? undefined : { dimension, key }
  if (selection.value) detailPanel.value?.scrollIntoView({ block: 'start' })
}

function title(demand: TrendDemand) {
  const items = observations(demand)
  return (items.find(item => item.stage === 'confirmed') || items[0])?.title
}

watch([source, snapshot], () => { month.value = '' })
watch([source, month, snapshot], () => { selection.value = undefined; list.value = 'confirmed'; limit.value = 20 })
watch([selection, list], () => { limit.value = 20 })
</script>

<template>
  <section class="panel">
    <header class="row">
      <div>
        <h2>需求趋势分析</h2>
        <p v-if="snapshot" class="muted">发布于 {{ new Date(snapshot.publishedAt).toLocaleString('zh-CN') }} · {{ snapshot.leadRows }} 条展会线索 · {{ snapshot.reportRows }} 条营业报告记录</p>
        <p v-else-if="leadCount !== null" class="muted">展会线索客户数 {{ leadCount }}</p>
      </div>
      <t-button theme="primary" :loading="starting" :disabled="state.job?.state === 'running'" @click="emit('start')">{{ snapshot ? '重新分析' : '生成趋势分析' }}</t-button>
    </header>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="state.job?.state === 'running'" role="status" class="muted">{{ state.job.total ? `正在分析 · ${state.job.done} / ${state.job.total}` : '正在读取源资料…' }}</p>
    <p v-if="state.job?.state === 'failed'" role="alert">{{ state.job.error }}</p>
    <p v-if="!snapshot && loading" role="status" class="muted">正在读取已发布分析…</p>
    <p v-else-if="!snapshot && !state.job && !error" class="muted">分析展会线索和 UCH 营业报告中的客户需求。</p>
  </section>

  <template v-if="snapshot">
    <section v-if="snapshot.skippedSources?.length" class="panel" role="status">
      <h2>部分资料待处理</h2>
      <p>已分析 {{ snapshot.leadRows + snapshot.reportRows - snapshot.skippedSources.length }} / {{ snapshot.leadRows + snapshot.reportRows }} 条资料。以下 {{ snapshot.skippedSources.length }} 条未通过模型校验，暂未计入需求榜单。重新分析时会重试。</p>
      <details>
        <summary>查看待处理的原表行</summary>
        <ul>
          <li v-for="item in snapshot.skippedSources" :key="item.id">
            <button class="link" type="button" @click="emit('source', item)">{{ snapshot.files.find(file => file.id === item.documentId)?.name || item.kind }} · {{ item.sheet }} 第 {{ item.row }} 行</button>
          </li>
        </ul>
      </details>
    </section>
    <section class="panel">
      <div class="row filters">
        <label>资料来源 <select v-model="source"><option v-for="option in sourceOptions" :key="option.value" :value="option.value">{{ option.label }}</option></select></label>
        <label>需求月份 <select v-model="month"><option value="">全部月份</option><option v-for="item in monthOptions" :key="item" :value="item">{{ item }}</option></select></label>
      </div>
      <dl class="stats">
        <div><dt>展会线索客户数</dt><dd>{{ snapshot.leadCustomers }}</dd></div>
        <div><dt>明确需求客户数</dt><dd>{{ customerCount }}</dd></div>
        <div><dt>{{ month ? '当月新增需求数' : '明确需求数' }}</dt><dd>{{ confirmed.length }}</dd></div>
      </dl>
      <p class="muted">展会线索客户数为原表全量去重。来源筛选按需求的证据来源，新增月份按需求跨来源首次明确记录。</p>
    </section>

    <section class="panel">
      <h2>每月新增明确需求</h2>
      <p v-if="!monthly.length" class="muted">暂无带日期的明确需求。</p>
      <p v-if="undated" class="muted">另有 {{ undated }} 条明确需求缺少日期。</p>
      <div v-if="monthly.length" class="months">
        <button v-for="item in monthly" :key="item.month" class="month" type="button" :aria-pressed="month === item.month" @click="month = month === item.month ? '' : item.month">
          <span>{{ item.month }}</span><meter min="0" :max="monthMax" :value="item.count" :aria-label="`${item.month} 新增需求`" /><strong>{{ item.count }}</strong>
        </button>
      </div>
    </section>

    <div class="rankings">
      <section v-for="ranking in rankings" :key="ranking.key" class="panel">
        <h2>{{ ranking.title }}</h2>
        <p v-if="!ranking.rows.length" class="muted">暂无明确数据。</p>
        <button v-for="item in ranking.rows.slice(0, 8)" :key="item.key" class="rank" type="button" :aria-pressed="selection?.dimension === ranking.key && selection.key === item.key" @click="selectRanking(ranking.key, item.key)">
          <strong>{{ item.label }}</strong><span>{{ item.customers.size }} 家 · {{ item.demands.length }} 条</span>
        </button>
      </section>
    </div>

    <section ref="detailPanel" class="panel">
      <div class="row">
        <h2>{{ list === 'confirmed' && selected ? selected.label : '需求明细' }}</h2>
        <div class="list-tabs">
          <button type="button" :aria-pressed="list === 'confirmed'" @click="list = 'confirmed'; selection = undefined">明确需求 {{ confirmed.length }}</button>
          <button type="button" :aria-pressed="list === 'interest'" @click="list = 'interest'; selection = undefined">初步兴趣 {{ interest.length }}</button>
          <button type="button" :aria-pressed="list === 'review'" @click="list = 'review'; selection = undefined">待确认 {{ review.length }}</button>
        </div>
      </div>
      <div v-if="selected && selectedMonthly.length" class="label-history">
        <p class="muted">每月首次明确涉及「{{ selected.label }}」的需求数</p>
        <div class="months">
          <div v-for="item in selectedMonthly" :key="item.month" class="month month-history">
            <span>{{ item.month }}</span><meter min="0" :max="selectedMonthMax" :value="item.count" :aria-label="`${item.month} 需求数`" /><strong>{{ item.count }}</strong>
          </div>
        </div>
      </div>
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
    </section>
  </template>
</template>

<style scoped>
.panel { min-width: 0; margin-bottom: 14px; padding: clamp(14px, 2vw, 24px); border: 1px solid var(--td-component-stroke); border-radius: 16px; background: var(--td-bg-color-container); }
h2 { margin: 0 0 8px; font-size: 20px; }
p { margin: 6px 0; }
.muted { color: var(--td-text-color-secondary); }
.row, .rank { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.row { flex-wrap: wrap; }
.filters { justify-content: flex-start; }
.filters select { margin-left: 4px; }
.stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.stats dd { margin: 2px 0; color: var(--td-brand-color); font-size: 32px; font-weight: 600; }
.rankings { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 290px), 1fr)); gap: 0 14px; }
.rank, .month, .list-tabs button, select { padding: 6px 9px; border: 1px solid var(--td-component-stroke); border-radius: 6px; background: var(--td-bg-color-container); color: var(--td-text-color-primary); font: inherit; }
.rank, .month, .list-tabs button { cursor: pointer; }
.rank { width: 100%; margin-top: 6px; text-align: left; }
.rank span { white-space: nowrap; }
[aria-pressed='true'] { border-color: var(--td-brand-color); color: var(--td-brand-color); }
.months { display: grid; gap: 4px; max-height: 290px; overflow: auto; }
.month { display: grid; grid-template-columns: 5em 1fr 3ch; align-items: center; gap: 8px; }
.month meter { width: 100%; }
.month-history { cursor: default; }
.label-history { margin: 8px 0 16px; }
.list-tabs { display: flex; gap: 6px; flex-wrap: wrap; }
.demand { padding: 9px 0; border-top: 1px solid var(--td-component-stroke); overflow-wrap: anywhere; }
.demand summary { cursor: pointer; }
.evidence { margin: 10px 0 0 12px; }
.link { border: 0; padding: 0; background: transparent; color: var(--td-brand-color); cursor: pointer; text-align: left; }
.link:hover { text-decoration: underline; }
</style>
