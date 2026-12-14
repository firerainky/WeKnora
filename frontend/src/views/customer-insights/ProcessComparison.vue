<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef } from 'vue'
import { listProcessComparisons, readProcessComparison, type SavedProcessComparison } from './processComparisonHistory'
import ProcessComparisonResults from './ProcessComparisonResults.vue'

const props = defineProps<{ initiallyOpen: boolean }>()
const savedComparison = shallowRef<SavedProcessComparison>()
const groupedHeading = ref<HTMLElement>()
const analysis = computed(() => savedComparison.value?.analysis)
const loading = ref(false)
const error = ref('')
const history = shallowRef<Awaited<ReturnType<typeof listProcessComparisons>>['records']>([])
const historyLoading = ref(false)
const historyLoaded = ref(false)
const historyMore = ref(false)
const historyError = ref('')
let request = 0
let historyRequest = 0

function message(failure: unknown, fallback: string) {
  const detail = (failure as { message?: unknown } | null)?.message
  return typeof detail === 'string' && detail.trim() ? detail : fallback
}

function loadOnOpen(event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open && !historyLoaded.value && !historyLoading.value) {
    void loadHistory()
  }
}

onBeforeUnmount(() => {
  request++
  historyRequest++
})

async function loadHistory(more = false) {
  const version = ++historyRequest
  historyLoading.value = true
  historyError.value = ''
  try {
    const page = await listProcessComparisons(more ? history.value.at(-1)?.id : undefined)
    if (version !== historyRequest) return
    history.value = more ? [...history.value, ...page.records] : page.records
    historyMore.value = page.more
    historyLoaded.value = true
  } catch (failure) {
    if (version === historyRequest) historyError.value = message(failure, '读取我的对照记录失败')
  } finally {
    if (version === historyRequest) historyLoading.value = false
  }
}

async function viewComparison(id: string) {
  const version = ++request
  loading.value = true
  error.value = ''
  try {
    const saved = await readProcessComparison(id)
    if (version !== request) return
    savedComparison.value = saved
    await nextTick()
    if (version === request) groupedHeading.value?.focus()
  } catch (failure) {
    if (version === request) error.value = message(failure, '打开旧工艺对照记录失败')
  } finally {
    if (version === request) loading.value = false
  }
}

</script>

<template>
  <details class="ucip-panel comparison-panel legacy-comparisons" :open="props.initiallyOpen" @toggle="loadOnOpen">
    <summary>旧工艺对照记录</summary>
    <div class="process-comparison">
      <p v-if="error" role="alert" class="comparison-message">{{ error }}</p>
      <section v-if="savedComparison" :key="savedComparison.id" class="process-comparison" aria-labelledby="legacy-comparison-heading">
        <header>
          <h3 id="legacy-comparison-heading" ref="groupedHeading" tabindex="-1">{{ savedComparison.title }}</h3>
          <p class="muted">{{ new Date(savedComparison.createdAt).toLocaleString('zh-CN') }}</p>
          <details>
            <summary>查看本次需求</summary>
            <p class="history-excerpt">{{ savedComparison.demand }}</p>
          </details>
        </header>
        <p v-if="analysis?.ambiguous" class="comparison-message">当时有些指标无法确定归属。</p>
        <template v-if="analysis?.entries">
          <div v-for="(entry, index) in analysis.entries" :key="index">
            <ProcessComparisonResults v-if="entry.result" :result="entry.result" :source="entry" :process="entry.process" />
            <p v-else class="comparison-message" role="status">{{ entry.process === 'deposition' ? '成膜' : '刻蚀' }} · {{ entry.error }}</p>
          </div>
        </template>
        <ProcessComparisonResults v-else :result="savedComparison.result" :source="savedComparison" />
      </section>
      <section aria-label="旧工艺对照列表" :aria-busy="historyLoading">
        <p v-if="historyError" role="alert" class="comparison-message">{{ historyError }}</p>
        <p v-else-if="historyLoading && !history.length" class="muted" role="status">正在读取对照记录…</p>
        <p v-else-if="historyLoaded && !history.length" class="muted">暂无旧工艺对照记录。</p>
        <ul v-if="history.length" class="comparison-history">
          <li v-for="record in history" :key="record.id">
            <button type="button" class="history-item" :disabled="loading" @click="viewComparison(record.id)">
              <strong>{{ record.title }}</strong>
              <span>{{ new Date(record.createdAt).toLocaleString('zh-CN') }} · {{ record.caseCount }} 条案例</span>
              <span class="history-excerpt">{{ record.excerpt }}</span>
            </button>
          </li>
        </ul>
        <t-button v-if="historyMore || historyError" variant="outline" :loading="historyLoading" @click="loadHistory(historyMore)">
          {{ historyError ? '重试读取记录' : '加载更多记录' }}
        </t-button>
      </section>
    </div>
  </details>
</template>

<style scoped>
.process-comparison { display: grid; gap: 14px; min-width: 0; }
.comparison-panel { min-width: 0; padding: clamp(14px, 2.5vw, 24px); }
h3 { margin: 0; font-size: 18px; }
p { margin: 8px 0 0; }
summary { cursor: pointer; color: var(--teal); font-weight: 650; }
.legacy-comparisons > .process-comparison { margin-top: 14px; }
.comparison-history { display: grid; gap: 8px; list-style: none; margin: 12px 0; padding: 0; }
.history-item { display: grid; gap: 4px; width: 100%; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
.history-item:disabled { opacity: .65; cursor: default; }
.history-item span { color: var(--muted); font-size: 13px; }
.history-excerpt { overflow-wrap: anywhere; white-space: pre-wrap; }
.muted { color: var(--muted); }
.comparison-message { color: light-dark(#885020, #f1c180); }
</style>
