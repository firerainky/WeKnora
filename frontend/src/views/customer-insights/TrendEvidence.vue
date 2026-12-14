<script setup lang="ts">
import { computed } from 'vue'
import type { TrendObservation, TrendSource, TrendDemand } from './demandTrends'
const props = defineProps<{
  item: TrendObservation
  attribution?: TrendDemand['attribution']
  preview?: boolean
}>()
const emit = defineEmits<{ source: [source: TrendSource] }>()
const report = computed(() => props.item.report)
const buyer = computed(() => {
  const p = props.item.parties
  if (!p || props.attribution === '登记线索') return ''
  if (p.issue === '买方未具名') return '另有采购方，原文未具名'
  const key = (v: string) => v.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
  return key(p.buyer) === key(p.subject) ? '' : p.buyer
})
const sections = computed(() => {
  const r = report.value
  if (!r) return []
  const seen = new Set<string>()
  return (
    [
      ['客户要求', r.requirements],
      ['验证与打样', r.validation],
      ['商务进度', r.commercial],
      ['后续机会', r.followUp ?? []],
      ['报告背景', r.context],
    ] as const
  )
    .map(([label, lines]) => {
      const quotes = lines.filter((q) => {
        if (seen.has(q)) return false
        seen.add(q)
        return true
      })
      return { label, quotes }
    })
    .filter((s) => s.quotes.length)
})
const showQuote = computed(() => !sections.value.some((s) => s.quotes.includes(props.item.quote)))
</script>

<template>
  <div class="evidence">
    <small v-if="report">{{ [report.model, report.application].filter(Boolean).join(' · ') }}</small>
    <dl v-if="item.parties && attribution !== '市场动态'">
      <dt>{{ attribution || '客户主体' }}</dt>
      <dd>{{ item.parties.subject || '未明确' }}</dd>
      <template v-if="item.parties.unit">
        <dt>下属组织</dt>
        <dd>{{ item.parties.unit }}</dd>
      </template>
      <dt>联系人</dt>
      <dd>{{ item.parties.contact || '未明确' }}</dd>
      <template v-if="buyer">
        <dt>实际采购方</dt>
        <dd>{{ buyer }}</dd>
      </template>
      <template v-if="item.parties.evidence && item.parties.evidence !== item.quote"
        ><dt>身份依据</dt>
        <dd>{{ item.parties.evidence }}</dd></template
      >
    </dl>
    <p v-if="showQuote">{{ item.quote }}</p>
    <dl v-if="sections.length">
      <template v-for="s in sections" :key="s.label">
        <dt>{{ s.label }}</dt>
        <dd>
          <p v-for="q in s.quotes" :key="q">{{ q }}</p>
        </dd>
      </template>
    </dl>
    <footer>
      <span>{{ item.source.date }} · {{ item.source.kind === 'report' ? '营业报告' : '展会线索' }}</span>
      <template v-for="(src, i) in [item.source, ...(report?.copies ?? [])]" :key="src.id">
        <span v-if="preview">{{ i ? '重复行 · ' : '' }}{{ src.sheet }} 第 {{ src.row }} 行</span>
        <button v-else type="button" @click="emit('source', src)">
          {{ i ? '重复行 · ' : '' }}{{ src.sheet }} 第 {{ src.row }} 行 ↗
        </button>
      </template>
    </footer>
  </div>
</template>
<style scoped>
.evidence {
  margin-top: 6px;
  overflow-wrap: anywhere;
}
dl {
  display: grid;
  grid-template-columns: 6em 1fr;
  gap: 10px;
  margin: 10px 0;
}
dd,
p {
  margin: 0;
  white-space: pre-wrap;
}
p + p {
  margin-top: 5px;
}
dt,
small,
footer {
  font-size: 13px;
  color: var(--muted);
}
footer {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 10px;
}
button {
  font: inherit;
  color: var(--teal);
  cursor: pointer;
  border: 0;
  padding: 0;
  background: none;
}
@container ucip (max-width:510px) {
  dl {
    grid-template-columns: 1fr;
    gap: 5px;
  }
}
</style>
