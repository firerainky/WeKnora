<script setup lang="ts">
import { computed, ref } from 'vue'
import { visibleDemandConditions, type Demand } from './customerDemands'
import type { SemiconLead } from './semiconLeads'
import type { SalesReport } from './salesReports'

const props = defineProps<{ demands: Demand[]; leads: SemiconLead[]; reports: SalesReport[] }>()
const emit = defineEmits<{ source: [lead: SemiconLead]; report: [report: SalesReport] }>()
const sourceLabels = computed(() => new Map([
  ...props.leads.map(lead => [lead.id, `线索 · 第 ${lead.row} 行`] as const),
  ...props.reports.map(report => [report.id, `报告 · ${report.sheet} 第 ${report.row} 行`] as const),
]))
const filter = ref('')
const rows = computed(() => {
  const query = filter.value.trim().toLowerCase()
  return props.demands.filter(demand =>
    [demand.title, ...demand.conditions, demand.progress || '', demand.question].some(value => value.toLowerCase().includes(query)),
  ).map(demand => ({ ...demand, conditions: visibleDemandConditions(demand) }))
})

function openSource(id: string) {
  const lead = props.leads.find(item => item.id === id)
  if (lead) emit('source', lead)
  else {
    const report = props.reports.find(item => item.id === id)
    if (report) emit('report', report)
  }
}
</script>

<template>
  <div class="demand-header"><h2>客户需求</h2><span v-if="demands.length">{{ rows.length }} 项</span></div>
    <p v-if="!demands.length">本次资料中未找到可独立推进的需求。</p>
    <template v-else>
      <label class="demand-search">
        <t-icon name="search" aria-hidden="true" />
        <input v-model="filter" type="search" aria-label="筛选需求" placeholder="搜索需求、条件或待确认事项" />
      </label>
      <ul v-if="rows.length" class="demand-list">
        <li v-for="(demand, index) in rows" :key="JSON.stringify([index, demand.title, demand.source_ids])" class="demand-entry">
          <div class="demand-entry-heading">
            <h3>{{ demand.title }}</h3>
            <div class="demand-sources" aria-label="原文">
              <button v-for="id in demand.source_ids" :key="id" type="button"
                :disabled="!sourceLabels.has(id)" @click="openSource(id)">
                {{ sourceLabels.get(id) || '来源待更新' }}
              </button>
            </div>
          </div>
          <dl v-if="demand.conditions.length || demand.progress" class="demand-facts">
            <div v-if="demand.conditions.length">
              <dt>明确条件</dt>
              <dd>{{ demand.conditions.join('；') }}</dd>
            </div>
            <div v-if="demand.progress">
              <dt>已记录进展</dt>
              <dd>{{ demand.progress }}</dd>
            </div>
          </dl>
          <details v-if="demand.question" class="demand-question">
            <summary>待确认</summary>
            <p>{{ demand.question }}</p>
          </details>
        </li>
      </ul>
      <p v-else>没有匹配的需求。</p>
    </template>
</template>

<style scoped>
.demand-header { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: 9px; }
.demand-header h2 { margin: 0; font-size: 22px; }
.demand-header > span { padding: 3px 9px; border-radius: 999px; background: var(--ucip-tint); color: var(--ucip-accent); font-size: 12px; font-weight: 650; }
p { margin: 8px 0; color: var(--muted); }
.demand-search { display: flex; align-items: center; gap: 8px; margin: 10px 0 14px; padding: 6px 9px; border: 1px solid var(--ucip-line); border-radius: 8px; background: var(--ucip-paper); color: var(--muted); }
.demand-search:focus-within { outline: 2px solid var(--ucip-accent); }
input { flex: 1; min-width: 0; border: 0; outline: none; background: transparent; color: var(--ink); font: inherit; }
.demand-list { list-style: none; margin: 0; padding: 0; }
.demand-entry { border-top: 1px solid var(--ucip-line); padding: 14px 0; overflow-wrap: anywhere; }
.demand-entry:last-child { padding-bottom: 0; }
.demand-entry-heading { display: grid; gap: 6px; }
.demand-entry h3 { margin: 0; font-size: 16px; }
.demand-sources { display: flex; flex-wrap: wrap; gap: 3px 10px; }
.demand-sources button { padding: 3px 7px; border: 0; border-radius: 5px; background: var(--ucip-tint); color: var(--ucip-accent); text-align: left; font: inherit; font-size: 12px; cursor: pointer; }
.demand-sources button:hover:not(:disabled) { text-decoration: underline; }
.demand-sources button:disabled { opacity: .5; cursor: default; }
.demand-facts { display: grid; gap: 5px; margin: 9px 0 0; line-height: 1.55; }
.demand-facts div { display: grid; grid-template-columns: 6em minmax(0, 1fr); gap: 6px; }
.demand-facts dt, .demand-question { color: var(--muted); }
.demand-facts dd { margin: 0; }
.demand-question { margin-top: 7px; }
.demand-question summary { width: fit-content; cursor: pointer; }
.demand-question p { margin: 4px 0 0; }
</style>
