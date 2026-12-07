<script setup lang="ts">
import { computed, ref } from 'vue'
import type { monthlyDemandTrend } from './demandTrends'

const props = defineProps<{ rows: ReturnType<typeof monthlyDemandTrend>; selected: string }>()
const emit = defineEmits<{ select: [month: string] }>()
const range = ref(12)
const visible = computed(() => props.rows.slice(-range.value))
const grid = computed(() => {
  const peak = Math.max(1, ...visible.value.map(row => Math.max(row.added, row.progressed)))
  const order = 10 ** Math.floor(Math.log10(Math.max(1, peak / 4)))
  const step = [1, 2, 5, 10].map(value => value * order).find(value => value >= peak / 4) ?? peak
  const count = Math.ceil(peak / step)
  return Array.from({ length: count + 1 }, (_, index) => (count - index) * step)
})
const percent = (count: number) => `${100 * count / grid.value[0]}%`

function coverage(row: (typeof props.rows)[number]) {
  if (row.records === null) return '资料覆盖未记录'
  if (!row.records) return '无资料覆盖'
  return `${row.records} 条资料${row.skipped ? `，${row.skipped} 条待处理` : ''}`
}
</script>

<template>
  <section v-if="rows.length" class="ucip-panel monthly-chart" aria-labelledby="demand-monthly-title">
    <header>
      <div>
        <h2 id="demand-monthly-title">需求月度走势</h2>
        <p>按需求去重计数。点击月份查看需求明细。</p>
      </div>
      <label v-if="rows.length > 12">展示范围 <select v-model.number="range"><option :value="12">最近 12 个月</option><option :value="24">最近 24 个月</option></select></label>
    </header>
    <div class="chart-key"><span><i class="new-key" />新增需求</span><span><i class="progress-key" />有进展的存量需求</span><span v-if="visible.some(row => row.records === 0)"><i class="gap-key" />无资料覆盖</span></div>
    <div class="chart-scroll" tabindex="0" role="region" aria-label="按月比较新增和有进展的需求">
      <div class="plot" :style="{ '--months': visible.length }">
        <div class="axis" aria-hidden="true">
          <span v-for="tick in grid" :key="tick" :style="{ bottom: percent(tick) }">{{ tick }}</span>
        </div>
        <div class="grid-lines" aria-hidden="true">
          <div v-for="tick in grid" :key="tick" :class="{ baseline: !tick }" :style="{ bottom: percent(tick) }" />
        </div>
        <div class="columns">
          <button v-for="row in visible" :key="row.month" type="button" :class="['month-column', { selected: selected === row.month }]"
            :aria-pressed="selected === row.month" :aria-label="`${row.month}，新增 ${row.added}，有进展 ${row.progressed}，${coverage(row)}`"
            :title="coverage(row)" @click="emit('select', row.month)">
            <span class="bars" aria-hidden="true">
              <template v-if="row.records !== 0">
                <span :class="['bar', 'new-key', { zero: !row.added }]" :style="{ height: percent(row.added) }"><b v-if="row.added">{{ row.added }}</b></span>
                <span :class="['bar', 'progress-key', { zero: !row.progressed }]" :style="{ height: percent(row.progressed) }"><b v-if="row.progressed">{{ row.progressed }}</b></span>
              </template>
              <span v-else class="bar gap-key zero" />
            </span>
            <span class="month-label">{{ row.month.slice(2).replace('-', '/') }}</span>
          </button>
        </div>
      </div>
    </div>
    <details class="data-table">
      <summary>查看月度数据表</summary>
      <table><thead><tr><th scope="col">月份</th><th scope="col">新增</th><th scope="col">有进展</th><th scope="col">资料覆盖</th></tr></thead>
        <tbody><tr v-for="row in visible" :key="row.month"><th scope="row">{{ row.month }}</th><td>{{ row.records === 0 ? '—' : row.added }}</td><td>{{ row.records === 0 ? '—' : row.progressed }}</td><td>{{ coverage(row) }}</td></tr></tbody>
      </table>
    </details>
  </section>
</template>

<style scoped>
.monthly-chart { --axis-color: var(--ucip-line); --column-new: light-dark(#167867, #59bead); --column-progress: light-dark(#6d89b4, #88a8d8); padding: clamp(16px, 2.5vw, 28px); }
header { display: flex; align-items: start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
h2 { margin: 0; font-size: 21px; font-weight: 700; }
p, label, summary { color: var(--muted); font-size: 13px; }
p { margin: 6px 0 0; }
select { margin-left: 4px; padding: 5px 8px; color: var(--ink); background: var(--surface); border: 1px solid var(--axis-color); border-radius: 7px; }
.chart-key { display: flex; flex-wrap: wrap; gap: 8px 18px; margin: 15px 0; font-size: 12px; color: var(--ink); }
.chart-key span { display: flex; align-items: center; gap: 6px; }
i { width: 10px; height: 10px; border-radius: 2px; }
.new-key { background: var(--column-new); }
.progress-key { background: var(--column-progress); }
.gap-key { background: repeating-linear-gradient(135deg, var(--axis-color) 0 2px, transparent 2px 5px); border: 1px solid var(--axis-color); }
.chart-scroll { overflow-x: auto; }
.plot { min-width: calc(34px + var(--months) * 48px); display: grid; grid-template-columns: 34px minmax(0, 1fr); padding-top: 24px; --chart-height: clamp(120px, 20vw, 205px); }
.axis, .grid-lines { position: relative; height: var(--chart-height); }
.axis { grid-column: 1; grid-row: 1; }
.axis span { position: absolute; right: 9px; transform: translateY(50%); color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.grid-lines, .columns { grid-column: 2; grid-row: 1; }
.grid-lines > div { position: absolute; inset-inline: 0; border-top: 1px solid var(--axis-color); }
.grid-lines .baseline { border-color: var(--muted); }
.columns { display: grid; grid-template-columns: repeat(var(--months), minmax(0, 1fr)); position: relative; }
.month-column { display: grid; grid-template-rows: var(--chart-height) 30px; padding: 0 3px; border: 0; border-radius: 5px; background: transparent; color: var(--ink); cursor: pointer; }
.month-column:hover, .month-column.selected { background: color-mix(in srgb, var(--column-new) 10%, transparent); }
.month-label { align-self: center; color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.selected .month-label { color: var(--teal); font-weight: 750; }
.bars { display: flex; justify-content: center; align-items: end; gap: 4px; }
.bar { position: relative; display: block; width: min(33%, 26px); border-radius: 4px 4px 0 0; }
.bar b { position: absolute; inset-inline: 0; bottom: calc(100% + 3px); text-align: center; color: var(--ink); font-size: 11px; font-variant-numeric: tabular-nums; }
.bar.zero { min-height: 2px; opacity: .55; }
.bar.gap-key { width: 56%; height: 9px; opacity: 1; }
.data-table { margin-top: 10px; }
.data-table summary { width: fit-content; cursor: pointer; }
table { margin-top: 8px; width: 100%; border-collapse: collapse; font-size: 13px; text-align: left; }
td, th { padding: 7px 8px; border-bottom: 1px solid var(--axis-color); }
</style>
