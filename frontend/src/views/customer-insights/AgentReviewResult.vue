<script setup lang="ts">
import { computed, ref } from 'vue'
import { resolveReferenceSource, type ReferenceSourceTarget } from '@/utils/referenceSources'
import { deviceLabels, metricLabels, type AgentResult, type Citation } from './agentReview'

const props = defineProps<{ result: AgentResult; inHistory?: boolean }>()
const emit = defineEmits<{ source: [target: ReferenceSourceTarget] }>()
const report = computed(() => props.result.report)
const selected = ref(-1)
const expanded = ref('')
const device = computed(() => report.value.device_assessments[selected.value])
const scopes = computed(() => new Map(report.value.scopes.map(item => [item.id, item])))
const questions = computed(() => report.value.questions.filter(q => !device.value || !q.metric_ids.length ||
  q.metric_ids.some(id => device.value?.metric_results.some(r => r.metric_id === id))))
function label(id: string) {
  const scope = scopes.value.get(id)
  return report.value.scopes.length > 1 && scope ? [scope.material, scope.process].filter(Boolean).join(' ') : ''
}
function ratio(basis: { numerator: string | null; denominator: string | null }, raw?: string) {
  if (!basis.numerator || !basis.denominator || raw?.includes('/')) return ''
  return basis.numerator + '/' + basis.denominator + ' '
}
const cases = computed(() => new Map(report.value.cases.map(item => [item.id, item])))
const rows = computed(() => report.value.metrics.flatMap(metric => {
  const match = device.value?.metric_results.find(row => row.metric_id === metric.id)
  if (device.value && !match) return []
  const comparisons = metric.comparisons.filter(c => !match || match.comparison_ids.includes(c.id))
    .map(c => ({ ...c, sample: cases.value.get(c.case_id) }))
  return [{ ...metric, comparisons, status: match?.status ?? metric.status }]
}))
// A generated summary can contradict the verified rows. Derive the headline from the selected evidence.
const headline = computed(() => {
  const outside = rows.value.filter(row => row.status === 'not_met' && row.comparisons.length && row.comparisons.every(c =>
    c.comparability === 'comparable' && c.evidence_type === 'measurement' && c.observed?.kind === 'number' && c.numeric_relation === 'outside'))
  if (outside.length) return outside.map(row => [label(row.scope_id), row.name].filter(Boolean).join(' ')).join('、') + '的实测值均未达到目标。'
  const missing = rows.value.filter(row => row.status === 'no_evidence')
  if (missing.length) return missing.map(row => [label(row.scope_id), row.name].filter(Boolean).join(' ')).join('、') + '暂无对应资料。'
  return device.value?.summary ?? report.value.summary
})
function open(citation: Citation) {
  const target = resolveReferenceSource(props.result.references, { chunkId: citation.chunk_id, anchorText: citation.quote || '' })
  if (target) emit('source', target)
}
</script>

<template>
  <article aria-label="技术初审结果">
    <h2 v-if="!inHistory">{{ report.title || '初审结果' }}</h2>
    <nav v-if="report.device_assessments.length" aria-label="设备综合评估">
      <button :aria-pressed="selected === -1" @click="selected = -1; expanded = ''">全部指标</button>
      <button v-for="(item, index) in report.device_assessments" :key="index" :aria-pressed="selected === index"
        @click="selected = index; expanded = ''">
        {{ item.model }}
        {{ label(item.scope_id) }}
        · {{ deviceLabels[item.assessment] }} · {{ item.metric_results.filter(r => r.status === 'met').length }}/{{ item.metric_results.length }} 项已证实满足
      </button>
    </nav>
    <p>{{ headline }}</p>
    <table v-if="rows.length">
      <thead><tr><th>指标</th><th>要求</th><th>资料值</th><th>判断</th></tr></thead>
      <tbody>
        <template v-for="row in rows" :key="row.id">
          <tr>
            <th scope="row">
              <button :aria-expanded="expanded === row.id" @click="expanded = expanded === row.id ? '' : row.id">
                <small v-if="!device && label(row.scope_id)" class="scope">{{ label(row.scope_id) }}</small>
                {{ expanded === row.id ? '▾' : '▸' }} {{ row.name }}
                <small v-if="row.original_term !== row.name">{{ row.original_term }}</small>
              </button>
            </th>
            <td>{{ ratio(row.basis, row.target?.raw || row.quote) }}{{ row.target?.raw || row.quote }}</td>
            <td>
              <div v-for="c in row.comparisons" :key="c.id">
                <small v-if="!device">{{ c.sample?.model }}</small> {{ ratio(c.basis, c.observed?.raw) }}{{ c.observed?.raw || '未量化' }}
              </div>
              <template v-if="!row.comparisons.length">—</template>
            </td>
            <td :class="row.status">{{ metricLabels[row.status] }}</td>
          </tr>
          <tr v-if="expanded === row.id" class="evidence">
            <td colspan="4">
              <div v-if="!device">{{ row.reason }}</div>
              <div v-else-if="!row.comparisons.length">该型号缺少此项对照资料。</div>
              <div v-for="c in row.comparisons" :key="c.id">
                <strong>{{ [c.sample?.model, c.sample?.material, c.sample?.process, ...(c.sample?.conditions ?? [])].filter(Boolean).join(' · ') }}</strong>
                {{ c.reason }}
                <div v-for="(citation, i) in [...c.citations, ...(c.sample?.citations ?? [])]" :key="i">
                  <button @click="open(citation)">{{ citation.kind === 'image' ? '查看原图' : '查看原文' }}</button>
                  {{ citation.quote }}
                </div>
              </div>
            </td>
          </tr>
        </template>
      </tbody>
    </table>
    <p v-for="(q, i) in questions" :key="i"><strong>待确认</strong>　{{ q.text }}</p>
  </article>
</template>

<style scoped>
article { min-width: 0; padding: clamp(14px, 2vw, 24px); border: 1px solid var(--border); border-radius: 16px; background: var(--surface); overflow-wrap: anywhere; }
h2 { margin: 0 0 12px; font-size: 18px; }
nav { display: flex; flex-wrap: wrap; gap: 8px; }
button { background: transparent; border: 0; color: var(--teal); font: inherit; padding: 0; cursor: pointer; text-align: left; }
nav button { padding: 6px 10px; border-radius: 8px; border: 1px solid var(--border); }
nav button[aria-pressed=true] { background: var(--teal); color: white; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
td, th { padding: 12px 6px; text-align: left; border-bottom: 1px solid var(--border); }
.scope { display: block; }
small { font-weight: 400; color: var(--muted); }
.evidence { line-height: 1.9; background: var(--td-bg-color-secondarycontainer); }
.evidence td > div + div { margin-top: 8px; }
.met { color: var(--teal); }
.not_met, .conflicting { color: var(--td-error-color); }
@media (max-width: 600px) {
  td, th { padding: 9px 3px; font-size: 13px; }
  small { display: block; }
}
</style>
