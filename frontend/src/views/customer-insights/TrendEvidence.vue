<script setup lang="ts">
import { computed } from 'vue'
import type { TrendObservation, TrendSource } from './demandTrends'
const props = defineProps<{ item: TrendObservation; preview?: boolean }>()
const emit = defineEmits<{ source: [source: TrendSource] }>()
const report = computed(() => props.item.report)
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
