<script setup lang="ts">
import { useInsightPage } from '@/router/insightRoutes'
import { computed, onMounted, ref } from 'vue'
import { get } from '@/utils/request'
import { metricLabels } from './agentReview'
import { researchDashboardPath } from './researchDashboard'
import { reviewActions, type ReviewInsights } from './reviewInsights'

const insightPage = useInsightPage()
const result = ref<ReviewInsights>()
const failed = ref(false)
const status = ref('')
const topics = computed(() => (result.value?.topics ?? []).map(t => ({
  ...t, signals: t.signals.filter(s => !status.value || s.status === status.value),
})).filter(t => t.signals.length))
async function load() {
  failed.value = false
  try {
    result.value = (await get<{ data: ReviewInsights }>(researchDashboardPath + '/technical-reviews', { timeout: 90000 })).data
  } catch {
    failed.value = true
  }
}
onMounted(load)
</script>

<template>
  <section class="ucip-panel review-insights">
    <h3>技术评估 · 跨客户指标对照</h3>
    <p v-if="failed" role="alert">读取评估失败。<button @click="load">重试</button></p>
    <p v-else-if="!result" role="status">正在核验评估来源…</p>
    <template v-else>
      <p v-if="result.hidden">有 {{ result.hidden }} 份评估报告无法核验引用，已从统计中排除。</p>
      <p v-if="!result.reviewed">当前需求版本暂无可汇总的完整评估报告。
        <RouterLink :to="{ name: insightPage('customerInsights'), query: { tab: 'trends' } }">从明确技术需求发起评估</RouterLink>
      </p>
      <template v-else>
        <p>按当前需求版本每个事项最近一次完成的评估汇总，共 {{ result.reviewed }} 项。按材料、工艺和指标同名归组，客户数按组去重。请逐条核对不同目标和实测条件。</p>
        <label>筛选评估判断
          <select v-model="status">
            <option value="">全部</option>
            <option v-for="(label, key) in metricLabels" :key="key" :value="key">{{ label }}</option>
          </select>
        </label>
        <p v-if="!topics.length">没有符合条件的指标。</p>
        <details v-for="(topic, i) in topics" :key="i">
          <summary>{{ topic.material || '材料待确认' }} · {{ topic.process }} · {{ topic.metric }}
            <small>全组 {{ topic.customers }} 家客户 · 当前 {{ topic.signals.length }} 条</small>
          </summary>
          <article v-for="(item, j) in topic.signals" :key="j">
            <RouterLink :to="{ name: insightPage('customerInsightTechnicalReview'), query: { review: item.reviewId } }">{{ item.company }} · 查看评估 ↗</RouterLink>
            <p>{{ item.target }}</p>
            <p v-if="item.readings.length">实测记录　{{ item.readings.join('；') }}</p>
            <strong>{{ metricLabels[item.status] }}</strong> · {{ reviewActions[item.status] }}
          </article>
        </details>
      </template>
    </template>
  </section>
</template>

<style scoped>
.review-insights { padding: 18px 22px; line-height: 1.6; overflow-wrap: anywhere; }
h3, p { margin: 0 0 6px; }
p, small { color: var(--muted); }
select, small { margin-left: 8px; }
details { margin-top: 10px; border-top: 1px solid var(--border); padding-top: 10px; }
summary { cursor: pointer; font-weight: 600; }
article { padding: 10px 14px; margin-top: 8px; background: var(--ucip-tint); border-radius: 8px; }
a, strong { color: var(--teal); }
</style>
