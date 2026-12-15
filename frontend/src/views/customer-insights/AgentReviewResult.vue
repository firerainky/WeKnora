<script setup lang="ts">
import { numericalNote, reviewConclusion, supportedQuestion } from './reviewComparison'
import { computed, ref } from 'vue'
import { resolveReferenceSource, type ReferenceSourceTarget } from '@/utils/referenceSources'
import { deviceLabels, metricLabels, type AgentResult, type Citation } from './agentReview'

const applicability = { comparable: '同条件可比', partial: '部分可比', unknown: '可比性待确认', incompatible: '条件不符' }
const props = defineProps<{ result: AgentResult; inHistory?: boolean }>()
const emit = defineEmits<{ source: [target: ReferenceSourceTarget] }>()
const report = computed(() => props.result.report)
const workflow = computed(() => {
  const lines: { label: string; names: string[] }[] = []
  let index = 0
  for (const { name, attempt } of props.result.stages ?? []) {
    if (attempt > 1 && lines.length) {
      const names = lines[lines.length - 1].names
      names[names.length - 1] = name + '（重试）'
      continue
    }
    if (name === '技术资料检索专家') {
      const scope = report.value.scopes[index++]
      lines.push({ label: scope ? [scope.material, scope.process].filter(Boolean).join(' ') : '', names: [name] })
    } else if (name.endsWith('工艺专家') && lines.length) {
      lines[lines.length - 1].names.push(name)
    } else {
      lines.push({ label: index > 1 ? '合并复核' : '', names: [name] })
    }
  }
  return lines
})
const selected = ref(-1)
const expanded = ref('')
const device = computed(() => report.value.device_assessments[selected.value])
const scopes = computed(() => new Map(report.value.scopes.map(item => [item.id, item])))
const questions = computed(() => {
  const demand = report.value.scopes.map(s => s.quote).join('\n')
  return report.value.questions.filter(q =>
    (!props.result.stages || supportedQuestion(q.text, demand)) &&
    (!device.value || !q.metric_ids.length || q.metric_ids.some(id => device.value?.metric_results.some(r => r.metric_id === id))))
})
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
const references = computed(() => new Map(props.result.references.map(r => [r.id, r])))
function generated(c: Citation) {
  return ['summary', 'table_summary', 'image_caption'].includes(references.value.get(c.chunk_id)?.chunk_type || '')
}
const headline = computed(() => reviewConclusion(rows.value) ||
  (rows.value.length && rows.value.every(m => m.status === 'met')
    ? '各指标分别有达标实测，是否在同一案例中同时满足请查看设备综合评估。'
    : device.value?.summary ?? report.value.summary))
const sources = computed(() => {
  const comparisons = rows.value.flatMap(m => m.comparisons)
  const citations = [...comparisons.flatMap(c => c.citations), ...comparisons.flatMap(c => c.sample?.citations ?? [])]
  if (!device.value) citations.push(...(props.result.background ?? []).map(b => b.citation))
  return [...new Set(citations.map(c => c.chunk_id))].map((id, index) => {
    const ref = references.value.get(id)
    const matches = citations.filter(c => c.chunk_id === id)
    const quotes = [...new Set(matches.map(c => c.quote).filter((q): q is string => !!q))]
    return { id, number: index + 1, title: ref?.knowledge_filename || ref?.knowledge_title || '原始资料',
      citation: matches[0], quotes: quotes.filter(q => !quotes.some(other => other !== q && other.includes(q))) }
  })
})
function numberOf(c: Citation) {
  return sources.value.find(s => s.id === c.chunk_id)?.number
}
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
    <div v-for="(line, i) in workflow" :key="i"><small>
      <strong v-if="line.label">{{ line.label }}　</strong>{{ line.names.join(' → ') }}
    </small></div>
    <p v-for="notice in result.notices" :key="notice">{{ notice }}</p>
    <p class="conclusion">{{ headline }}</p>
    <table v-if="rows.length">
      <thead><tr><th>指标</th><th>要求</th><th>资料值与出处</th><th>判断</th></tr></thead>
      <tbody>
        <template v-for="row in rows" :key="row.id">
          <tr class="metric">
            <th scope="row">
              <button :aria-expanded="expanded === row.id" @click="expanded = expanded === row.id ? '' : row.id">
                <small v-if="!device && label(row.scope_id)" class="scope">{{ label(row.scope_id) }}</small>
                {{ expanded === row.id ? '▾' : '▸' }} {{ row.name }}
                <small v-if="row.original_term !== row.name && row.original_term !== row.quote">{{ row.original_term }}</small>
              </button>
            </th>
            <td data-label="要求">
              {{ ratio(row.basis, row.target?.raw || row.quote) }}{{ row.target?.raw || row.quote }}
              <small v-if="row.target && row.quote.includes(row.target.raw)" class="note">{{ row.quote.split(row.target.raw).at(-1)?.replace(/^[，,]/, '') }}</small>
            </td>
            <td data-label="资料值与出处">
              <div v-for="c in row.comparisons" :key="c.id" class="reading">
                <small v-if="!device">{{ c.sample?.model }}</small> {{ ratio(c.basis, c.observed?.raw) }}{{ c.observed?.raw || '未量化' }}
                <button v-for="(citation, i) in c.citations" :key="i" class="index" type="button"
                  :aria-label="row.name + ' 查看原文 ' + numberOf(citation)" @click="open(citation)">[{{ numberOf(citation) }}]</button>
                <small v-if="result.evidenceReasons?.[c.id]" class="note">原文支持实测 · {{ applicability[c.comparability] }}</small>
                <small v-if="c.citations.some(generated)" class="note">自动摘要，需核对原件</small>
                <small v-else class="note">{{ numericalNote(row.target, c) }}</small>
              </div>
              <template v-if="!row.comparisons.length">—</template>
            </td>
            <td data-label="判断" :class="row.status">{{ metricLabels[row.status] }}</td>
          </tr>
          <tr v-if="expanded === row.id" class="evidence">
            <td colspan="4">
              <div>需求原文　{{ row.quote }}</div>
              <div v-if="!device">{{ row.reason }}</div>
              <div v-else-if="!row.comparisons.length">该型号缺少此项对照资料。</div>
              <div v-for="c in row.comparisons" :key="c.id">
                <strong>{{ [c.sample?.model, c.sample?.material, c.sample?.process, ...(c.sample?.conditions ?? [])].filter(Boolean).join(' · ') }}</strong>
                <template v-if="result.evidenceReasons?.[c.id]">
                  <template v-if="result.evidenceChecks?.[c.id]">
                    <div>证据归属　{{ result.evidenceChecks[c.id].object }}</div>
                    <div>指标含义　{{ result.evidenceChecks[c.id].quantity }}</div>
                  </template>
                  <div>实测依据　{{ result.evidenceReasons[c.id] }}</div>
                  <div>需求适用性　{{ applicability[c.comparability] }} · {{ c.reason }}</div>
                </template>
                <template v-else-if="c.observed?.raw.includes('±') && c.comparability === 'partial' && numericalNote(row.target, c)">
                  {{ numericalNote(row.target, c) }}。统计口径待确认，不能直接判断验收结果。
                </template>
                <template v-else>{{ c.reason }}</template>
                <div v-for="(citation, i) in result.evidenceReasons ? c.citations : [...c.citations, ...(c.sample?.citations ?? [])]" :key="i">
                  <button @click="open(citation)">[{{ numberOf(citation) }}] {{ citation.kind === 'image' ? '查看原图' : '查看原文' }}</button>
                  {{ citation.quote }}
                </div>
              </div>
            </td>
          </tr>
        </template>
      </tbody>
    </table>
    <section v-if="!device && result.background?.length" class="sources">
      <h3>技术背景与研发线索</h3>
      <small>这些资料说明已有的工艺研究或观察结果，单凭这些信息无法判断指标是否达标。点击编号查看原文。</small>
      <p v-for="(item, index) in result.background" :key="index">
        <strong>{{ item.grade === 'C' ? '技术背景' : '研发线索' }}</strong>　{{ item.reason }}
        <button class="index" @click="open(item.citation)">[{{ numberOf(item.citation) }}]</button>
      </p>
    </section>
    <section v-if="sources.length" class="sources" aria-label="原文索引">
      <h3>原文索引</h3>
      <div v-for="source in sources" :key="source.id">
        <button type="button" @click="open(source.citation)">[{{ source.number }}] {{ source.title }} ↗</button>
        <small v-if="generated(source.citation)"> 自动摘要，需核对原件</small>
        <details v-if="source.quotes.length">
          <summary>查看引用片段</summary>
          <p v-for="quote in source.quotes" :key="quote">{{ quote }}</p>
        </details>
      </div>
    </section>
    <section v-if="questions.length" class="follow-up" aria-label="后续核实建议">
      <h3>后续核实建议</h3>
      <small>由系统根据本次初审生成，仅供后续补查、量测或打样参考。</small>
      <ul><li v-for="(q, i) in questions" :key="i">{{ q.text }}</li></ul>
    </section>
  </article>
</template>

<style scoped>
article { container-type: inline-size; min-width: 0; padding: clamp(14px, 2vw, 24px); border: 1px solid var(--border); border-radius: 16px; background: var(--surface); overflow-wrap: anywhere; }
h2 { margin: 0 0 12px; font-size: 18px; }
nav { display: flex; flex-wrap: wrap; gap: 8px; }
button { background: transparent; border: 0; color: var(--teal); font: inherit; padding: 0; cursor: pointer; text-align: left; }
nav button { padding: 6px 10px; border-radius: 8px; border: 1px solid var(--border); }
nav button[aria-pressed=true] { background: var(--teal); color: white; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
td, th { padding: 12px 6px; text-align: left; border-bottom: 1px solid var(--border); }
.scope, .note { display: block; }
.index { font-weight: 600; padding: 2px 4px; text-decoration: underline; }
.reading + .reading { margin-top: 8px; }
.sources { border-top: 1px solid var(--border); margin-top: 16px; padding-top: 12px; }
.follow-up { margin-top: 22px; padding: 14px 16px; border-left: 3px solid var(--teal); background: var(--td-bg-color-secondarycontainer); border-radius: 4px; line-height: 1.65; }
.follow-up ul { margin: 8px 0 0; padding-left: 20px; }
.follow-up li + li { margin-top: 6px; }
.follow-up h3, .sources h3 { font-size: 15px; margin: 0 0 8px; }
.sources details { margin: 4px 0 10px; font-size: 13px; }
.sources summary { cursor: pointer; color: var(--muted); }
.sources p { white-space: pre-wrap; }
.conclusion, .reading, .sources { line-height: 1.6; }
small { font-weight: 400; color: var(--muted); }
.evidence { line-height: 1.9; background: var(--td-bg-color-secondarycontainer); }
.evidence td > div + div { margin-top: 8px; }
.met { color: var(--teal); }
.not_met, .conflicting { color: var(--td-error-color); }
@container (max-width: 580px) {
  table, tbody, tr, td, th { display: block; }
  thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .metric { padding: 10px 0; border-top: 1px solid var(--border); }
  .metric th, .metric td { border: 0; padding: 4px 0; }
  .metric td { display: grid; grid-template-columns: 7em minmax(0, 1fr); font-size: 14px; }
  .metric td::before { content: attr(data-label); color: var(--muted); grid-row: 1; }
  .metric .reading { grid-column: 2; }
  .index { padding: 2px 6px; }
}
</style>
