<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { makeSteerClientId } from '@/utils/steerId'
import { createProcessComparison, listProcessComparisons, readProcessComparison, type SavedProcessComparison } from './processComparisonHistory'
import ProcessComparisonResults from './ProcessComparisonResults.vue'
import type { ProcessKind } from './processComparison'

const demand = ref('')
const process = ref<ProcessKind | ''>('')
const savedComparison = shallowRef<SavedProcessComparison>()
const comparisonResults = ref<InstanceType<typeof ProcessComparisonResults>>()
const loading = ref(false)
const error = ref('')
const history = shallowRef<Awaited<ReturnType<typeof listProcessComparisons>>['records']>([])
const historyLoading = ref(false)
const historyMore = ref(false)
const historyError = ref('')
let request = 0
let historyRequest = 0
let pendingId = ''

function message(failure: unknown, fallback: string) {
  const detail = (failure as { message?: unknown } | null)?.message
  return typeof detail === 'string' && detail.trim() ? detail : fallback
}

function clearResult() {
  request++
  pendingId = ''
  savedComparison.value = undefined
  loading.value = false
  error.value = ''
}

watch([demand, process], clearResult, { flush: 'sync' })
onMounted(() => { void loadHistory() })
onBeforeUnmount(() => {
  clearResult()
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
  } catch (failure) {
    if (version === historyRequest) historyError.value = message(failure, '读取我的对照记录失败')
  } finally {
    if (version === historyRequest) historyLoading.value = false
  }
}

async function viewComparison(id: string) {
  clearResult()
  const version = ++request
  loading.value = true
  try {
    const saved = await readProcessComparison(id)
    if (version !== request) return
    demand.value = saved.demand
    process.value = saved.result.process ?? 'etching'
    savedComparison.value = saved
    await nextTick()
    comparisonResults.value?.focusHeading()
  } catch (failure) {
    if (version === request) error.value = message(failure, '打开对照记录失败')
  } finally {
    if (version === request) loading.value = false
  }
}

async function run() {
  const input = demand.value.trim()
  if (!input || loading.value) return
  const id = pendingId || makeSteerClientId()
  clearResult()
  pendingId = id
  const version = ++request
  loading.value = true
  try {
    const saved = await createProcessComparison(id, input, process.value || undefined)
    if (version !== request) return
    savedComparison.value = saved
    pendingId = ''
    void loadHistory()
  } catch (failure) {
    if (version === request) error.value = message(failure, '工艺对照未完成，请重试')
  } finally {
    if (version === request) loading.value = false
  }
}

</script>

<template>
  <section class="process-comparison" aria-labelledby="process-title">
    <form class="ucip-panel comparison-panel" @submit.prevent="run">
      <h2 id="process-title">工艺对照</h2>
      <p class="muted">输入材料、样品条件和目标指标，查找刻蚀或成膜的历史实测。</p>
      <div class="comparison-input">
        <label for="comparison-process">工艺</label>
        <select id="comparison-process" v-model="process">
          <option value="">自动识别</option>
          <option value="etching">刻蚀</option>
          <option value="deposition">成膜</option>
        </select>
      </div>
      <label class="comparison-input">
        <span>客户要求</span>
        <textarea v-model="demand" rows="4" maxlength="3000" required
          :placeholder="process === 'etching' ? '例如：6 英寸 PZT 刻蚀，刻蚀速率 >70 nm/min；选择比 PZT/PR >0.5；WIW <5%。' : '例如：300 mm 基板做 OTS 成膜，平均膜厚 20–30 nm；片内膜厚均匀度（1σ）≤3%。'" />
      </label>
      <t-button type="submit" theme="primary" :loading="loading" :disabled="!demand.trim() || loading">对照历史实测</t-button>
    </form>
    <p v-if="error" role="alert" class="comparison-message">{{ error }}</p>
    <ProcessComparisonResults v-if="savedComparison" ref="comparisonResults" :key="savedComparison.id"
      :result="savedComparison.result" :source="savedComparison">
      <template #meta>
        <p class="muted">已保存 · {{ new Date(savedComparison.createdAt).toLocaleString('zh-CN') }} · 仅本人可见</p>
      </template>
    </ProcessComparisonResults>
    <section class="ucip-panel comparison-panel" aria-labelledby="my-comparisons-heading">
      <div class="comparison-header">
        <h3 id="my-comparisons-heading">我的对照记录</h3>
        <span class="muted">仅本人可见</span>
      </div>
      <p v-if="historyError" role="alert" class="comparison-message">{{ historyError }}</p>
      <p v-else-if="historyLoading && !history.length" class="muted" role="status">正在读取对照记录…</p>
      <p v-else-if="!history.length" class="muted">完成后的对照会自动保存。</p>
      <ul v-if="history.length" class="comparison-history">
        <li v-for="record in history" :key="record.id">
          <button type="button" class="history-item" :disabled="loading" @click="viewComparison(record.id)">
            <strong>{{ record.title }}</strong>
            <span>{{ new Date(record.createdAt).toLocaleString('zh-CN') }} · {{ record.caseCount }} 条案例</span>
            <span class="history-excerpt">{{ record.excerpt }}</span>
          </button>
        </li>
      </ul>
      <t-button v-if="historyMore || historyError" variant="outline" :loading="historyLoading" @click="loadHistory(historyMore && !historyError)">
        {{ historyError ? '重试读取记录' : '加载更多记录' }}
      </t-button>
    </section>
  </section>
</template>

<style scoped>
.process-comparison { display: grid; gap: 14px; min-width: 0; }
.comparison-panel { min-width: 0; padding: clamp(14px, 2.5vw, 24px); }
h2, h3, h4 { margin: 0; }
h2 { font-size: 23px; }
h3 { font-size: 18px; }
p { margin: 8px 0 0; }
.comparison-input { display: grid; gap: 6px; margin: 16px 0; font-weight: 650; }
select { width: fit-content; padding: 8px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; font-weight: 400; }
textarea { width: 100%; box-sizing: border-box; padding: 10px 12px; resize: vertical; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; font-weight: 400; }
.comparison-header { display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; }
.comparison-history { display: grid; gap: 8px; list-style: none; margin: 12px 0; padding: 0; }
.history-item { display: grid; gap: 4px; width: 100%; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
.history-item:disabled { opacity: .65; cursor: default; }
.history-item span { color: var(--muted); font-size: 13px; }
.history-excerpt { overflow-wrap: anywhere; }
.muted { color: var(--muted); }
.comparison-message { color: light-dark(#885020, #f1c180); }
</style>
