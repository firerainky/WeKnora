<script setup lang="ts">
import { useInsightPage } from '@/router/insightRoutes'
import { computed, ref, watch } from 'vue'
import type { ArchivedCompany } from './customerArchive'
import { visibleDemandConditions } from './customerDemands'
import { followUpSignals, demandRoute, reviewTopics, sourceText, reviewBlocker } from './customerTechnicalReview'
import { listTopicReviews, reviewHistoryLabels, type TopicReview } from './technicalReviewHistory'
import type { SalesReport } from './salesReports'
import type { SemiconLead } from './semiconLeads'

const insightPage = useInsightPage()
const props = defineProps<{ companies: ArchivedCompany[]; snapshotId: string; directory?: boolean }>()
defineEmits<{ source: [row: SalesReport | SemiconLead] }>()
const filter = ref('')
const category = ref('全部')
const limit = ref(15)
const focus = ref('all')
const reviews = ref<TopicReview[]>([])
const reviewState = ref<'loading' | 'error' | 'ready'>('loading')
const key = (customer: string, topic: string) => JSON.stringify([customer,topic])
watch(() => props.snapshotId, async (id, _, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  reviews.value = []
  reviewState.value = 'loading'
  try {
    const rows = await listTopicReviews(id)
    if (current) {
      reviews.value = rows
      reviewState.value = 'ready'
    }
  } catch { if (current) reviewState.value = 'error' }
}, { immediate: true })
const items = computed(() => {
  const byTopic = new Map(reviews.value.map(r => [key(r.customerKey,r.topicKey), r]))
  const rows = props.companies.flatMap(company => reviewTopics(company).map(topic => {
    const id = key(company.key, topic.key)
    const latest = byTopic.get(id)
    const route = demandRoute(topic)
    const query = { customer: company.key, topic: topic.key, snapshot: props.snapshotId, from: props.directory ? 'list' : undefined }
    return { id, company, topic, route, query, signals: followUpSignals(topic), review: latest?.inputVersion === company.inputVersion ? latest : undefined,
      date: topic.records[0]?.date || '', conditions: visibleDemandConditions(topic) }
  }))
  return props.directory ? rows.sort((a,b) => b.date.localeCompare(a.date)) : rows
})
const groups = computed(() => ['全部','可评估','待补充','市场关注','商务跟进'].map(label => ({
  label, count: items.value.filter(r => label === '全部' || r.route === label).length,
})))
const rows = computed(() => {
  const q = filter.value.trim().toLowerCase()
  return items.value.filter(({company,topic,route,signals,review}) => {
    if (category.value !== '全部' && route !== category.value) return false
    if (focus.value === 'pending' && (reviewState.value !== 'ready' || route !== '可评估' || review)) return false
    if (focus.value === 'reviewed' && !review) return false
    if (focus.value === 'multiple' && !signals.multiple) return false
    if (focus.value === 'business' && !signals.business) return false
    if (focus.value === 'validation' && !signals.validation) return false
    return [company.name,topic.title,...topic.conditions,topic.progress,topic.question].some(s => s?.toLowerCase().includes(q))
  })
})
watch([filter, category, focus], () => { limit.value = 15 })
</script>

<template>
  <div class="demand-header">
    <h2>{{ directory ? '档案需求清单' : '客户需求' }}</h2>
    <span>{{ rows.length }} 项</span>
  </div>
  <p v-if="directory">按客户档案中已整理的事项列出，最近沟通在前。分类供跟进参考，评估范围为刻蚀和成膜。</p>
  <p v-if="!items.length">本次资料中未找到可独立推进的需求。</p>
  <template v-else>
    <div class="tools">
      <label class="demand-search">
        <t-icon name="search" aria-hidden="true" />
        <input v-model="filter" type="search" aria-label="筛选需求" placeholder="搜索客户、需求、条件或进展" />
      </label>
      <select v-model="focus" aria-label="跟进筛选">
        <option value="all">全部跟进事项</option>
        <option value="pending">本版待评估</option>
        <option value="reviewed">本版有评估记录</option>
        <option value="multiple">多次沟通</option>
        <option value="validation">涉及打样或验证</option>
        <option value="business">涉及商务</option>
      </select>
      <div class="filters" role="group" aria-label="需求分类">
        <button v-for="g in groups.filter(g => g.count)" :key="g.label" type="button"
          :aria-pressed="category === g.label" @click="category = g.label">{{ g.label }} {{ g.count }}</button>
      </div>
    </div>
    <p v-if="reviewState === 'error'" role="alert">暂时无法读取关联的评估记录。</p>
    <p v-if="focus === 'pending' || focus === 'reviewed'">仅统计本版档案中与事项直接关联的记录。手动录入、旧版及需求趋势发起的评估另见评估历史。</p>
    <ul v-if="rows.length" class="demand-list">
      <li v-for="{ id,company,topic,route,date,query,review,conditions } in rows.slice(0, limit)" :key="id" class="demand-entry">
        <div class="meta">
          <RouterLink v-if="directory" :to="{name: insightPage('customerInsights'), query: {customer: company.key}}">{{ company.name }}</RouterLink>
          <span v-if="date">{{ date }}</span>
          <span class="tag" :class="{ ready: route === '可评估' }">{{ route }}</span>
        </div>
        <h3>{{ topic.title }}</h3>
        <dl class="demand-facts">
          <div v-if="conditions.length"><dt>明确条件</dt><dd>{{ conditions.join('；') }}</dd></div>
          <div v-if="topic.progress"><dt>已记录进展</dt><dd>{{ topic.progress }}</dd></div>
          <div v-if="topic.question"><dt>待确认</dt><dd>{{ topic.question }}</dd></div>
          <div v-else-if="route === '待补充'"><dt>待补充</dt><dd>{{ reviewBlocker(topic) }}</dd></div>
        </dl>
        <div class="actions">
          <details v-if="topic.records.length">
            <summary>关联沟通与原文 · {{ topic.records.length }} 条</summary>
            <div v-for="record in topic.records" :key="record.id" class="event">
              <button type="button" @click="$emit('source',record.source)">
                {{ record.date || '日期未登记' }} · {{ record.kind === 'lead' ? '展会线索' : '营业报告' }} · {{ record.source.sheet }} 第 {{ record.source.row }} 行 ↗
              </button>
              <p>{{ sourceText(record) }}</p>
              <p v-if="record.nextAction">计划跟进　{{ record.nextAction }}</p>
            </div>
          </details>
          <RouterLink v-if="review" :to="{name: insightPage('customerInsightTechnicalReview'),query:{...query,review:review.id}}">
            最近评估 · {{ reviewHistoryLabels[review.status] }} ↗
          </RouterLink>
          <RouterLink v-if="topic.records.length && route !== '商务跟进'" :to="{name:insightPage('customerInsightTechnicalReview'),query}">
            {{ route === '可评估' ? (review ? '重新评估' : '发起评估') : '补充技术要求' }} →
          </RouterLink>
        </div>
      </li>
    </ul>
    <p v-else>没有匹配的需求。</p>
    <button v-if="rows.length > limit" type="button" class="more" @click="limit += 15">查看更多需求</button>
  </template>
</template>

<style scoped>
.demand-header,.tools,.filters,.actions,.meta,.demand-search {display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.demand-header h2 {margin:0;font-size:21px}
.demand-header span,.tag,.filters button {background:var(--ucip-tint);padding:4px 9px;border-radius:6px}
.meta,.demand-header span,.filters button,.actions {font-size:13px}
.tools {margin:16px 0;justify-content:space-between}
.filters {gap:5px}
button,a {color:var(--ucip-accent);font:inherit;font-weight:600;cursor:pointer}
button {border:0;background:none;padding:0;text-align:left}
a {text-decoration:none}
a:hover,summary:hover,.event button:hover {text-decoration:underline}
.filters button[aria-pressed=true] {color:var(--ucip-paper);background:var(--ucip-accent)}
.ready {color:var(--ucip-accent);font-weight:650}
.demand-search {border:1px solid var(--ucip-line);border-radius:8px;flex:1;min-width:min(220px,100%);padding:8px 10px}
select {max-width:100%;background:var(--ucip-paper);color:inherit;border:1px solid var(--ucip-line);font:inherit;border-radius:8px;padding:8px}
.demand-search:focus-within {outline:2px solid var(--ucip-accent)}
input {border:0;outline:none;min-width:0;flex:1;background:transparent;color:inherit;font:inherit}
.demand-list {padding:0;list-style:none;margin:0}
.demand-entry {border-top:1px solid var(--ucip-line);padding:18px 0;overflow-wrap:anywhere}
h3 {font-size:16px;margin:8px 0}
p,.meta,dt {color:var(--muted)}
p {margin:6px 0;line-height:1.6}
.demand-facts {display:grid;gap:5px;margin:10px 0;line-height:1.6}
.demand-facts div {display:grid;grid-template-columns:5.5em 1fr}
dd {margin:0}
.actions {gap:10px 18px}
summary {cursor:pointer;color:var(--ucip-accent)}
details[open] {width:100%}
.event {padding:6px 12px;border-left:2px solid var(--ucip-line);margin:10px 0}
.event p {white-space:pre-wrap;color:inherit}
.more {display:block;margin:12px auto}
</style>
