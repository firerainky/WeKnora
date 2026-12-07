<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { EtchingWorkbookCase } from './etchingWorkbookReview'

const props = defineProps<{ cases: EtchingWorkbookCase[]; demand: string; sourceAvailable: boolean; hypothetical: boolean }>()
const customerProcess = computed(() => props.demand.match(/\b(?:ICP|RIE|IBE)\s*(?:[干濕湿]法)?(?:刻蚀|蚀刻|etch(?:ing)?)/i)?.[0])
const emit = defineEmits<{ source: [record: EtchingWorkbookCase] }>()
const expandedRows = ref(new Set<number>())
watch(() => props.cases, () => expandedRows.value.clear())
</script>

<template>
  <section class="etching-review" aria-label="刻蚀原表核对">
    <header>
      <h2>刻蚀原表核对</h2>
      <p class="muted">按《刻蚀数据.xlsx》核对。同一原表记录中的材料、机台和实测值成组展示。</p>
      <p v-if="customerProcess"><strong>需求工艺</strong> {{ customerProcess }}</p>
      <details>
        <summary>查看本次需求</summary>
        <p class="quote">{{ demand }}</p>
      </details>
    </header>

    <article v-for="record in cases" :key="`${record.source.knowledge_id}:${record.row}`">
      <div class="case-heading">
        <h3>{{ record.material }} · {{ record.model }}</h3>
        <button v-if="sourceAvailable" type="button" class="source-link" @click="emit('source', record)">
          《刻蚀数据.xlsx》{{ record.sheet }} 第 {{ record.row }} 行
        </button>
        <span v-else class="muted">{{ record.sheet }} 第 {{ record.row }} 行 · 原表版本未保存</span>
      </div>
      <dl class="case-conditions">
        <div v-if="record.application"><dt>应用领域</dt><dd>{{ record.application }}</dd></div>
        <div v-if="record.stage"><dt>Stage</dt><dd>{{ record.stage }}</dd></div>
        <div v-if="record.size"><dt>尺寸</dt><dd>{{ record.size }}</dd></div>
        <div v-if="record.carrier"><dt>载体</dt><dd>{{ record.carrier }}</dd></div>
      </dl>
      <div class="case-table" tabindex="0" role="region" aria-label="客户要求与原表实测">
        <table>
          <thead><tr><th scope="col">指标</th><th scope="col">{{ hypothetical ? '假设指标' : '本次需求' }}</th><th scope="col">历史实测</th><th scope="col">数值核对</th></tr></thead>
          <tbody>
            <tr v-for="metric in record.metrics.filter(metric => metric.customer || expandedRows.has(record.row))" :key="metric.id">
              <th scope="row">{{ metric.label }}</th>
              <td>{{ metric.customer || '—' }}</td>
              <td>
                {{ metric.observed || '—' }}
                <span v-if="metric.normalizedObserved" class="converted">{{ metric.normalizedObserved }}</span>
                <span v-if="metric.observed" class="cell-address">{{ metric.cell }}</span>
              </td>
              <td><span class="assessment" :class="metric.tone">{{ metric.assessment }}</span></td>
            </tr>
          </tbody>
        </table>
      </div>
      <button v-if="record.metrics.some(metric => !metric.customer)" type="button" class="source-link extra-metrics"
        :aria-expanded="expandedRows.has(record.row)"
        @click="expandedRows.has(record.row) ? expandedRows.delete(record.row) : expandedRows.add(record.row)">
        {{ expandedRows.has(record.row) ? '收起其他原表指标' : '查看其他原表指标' }}
      </button>
      <p class="muted">上表核对了原表单元格和数值。用于本次客户验收前，需确认当前样片结构、设备配置和实测口径与历史记录是否可比。</p>
      <p v-if="/Recipe|量产|mass production/i.test(demand)" class="muted">量产和 Recipe 支持需另查工艺发布或量产验证记录；此表记录调试结果。</p>
      <details v-if="record.historicalSpec">
        <summary>查看原表的历史客户规格</summary>
        <p class="quote">{{ record.historicalSpec }}</p>
      </details>
    </article>
  </section>
</template>

<style scoped>
.etching-review { display: grid; gap: 14px; min-width: 0; }
header, article { min-width: 0; padding: clamp(14px, 2vw, 24px); border: 1px solid var(--border); border-radius: 16px; background: var(--surface); }
h2, h3 { margin: 0; }
h2 { font-size: 20px; }
h3 { font-size: 17px; }
p { margin: 8px 0 0; }
.muted, dt, .converted { color: var(--muted); }
.quote { white-space: pre-wrap; overflow-wrap: anywhere; }
.case-heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px; }
.case-conditions { display: flex; flex-wrap: wrap; gap: 8px 24px; margin: 12px 0; }
.case-conditions div { display: flex; gap: 6px; }
dd { margin: 0; font-weight: 600; }
.case-table { overflow-x: auto; }
table { width: 100%; min-width: 590px; border-collapse: collapse; }
th, td { padding: 10px 12px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
thead { background: var(--td-bg-color-secondarycontainer); }
.converted, .cell-address { display: block; font-size: .87em; }
.cell-address { margin-top: 2px; color: var(--muted); }
.assessment { font-weight: 650; }
.assessment.warning { color: light-dark(#885020, #f1c180); }
.assessment.positive { color: var(--teal); }
details { margin-top: 10px; }
summary, .source-link { color: var(--teal); cursor: pointer; }
.source-link { border: 0; padding: 0; background: transparent; font: inherit; text-align: left; }
.source-link:hover, .source-link:focus-visible { text-decoration: underline; }
.extra-metrics { margin-top: 8px; }
</style>
