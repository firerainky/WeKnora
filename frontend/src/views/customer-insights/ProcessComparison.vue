<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { makeSteerClientId } from '@/utils/steerId'
import { createProcessComparison, listProcessComparisons, readProcessComparison, type SavedProcessComparison } from './processComparisonHistory'
import type { ProcessKind } from './processComparison'

const props = defineProps<{ initialDemand?: string }>()
const demand = ref(props.initialDemand || '')
const process = ref<ProcessKind | ''>('')
const savedComparison = shallowRef<SavedProcessComparison>()
const resultHeading = ref<HTMLElement>()
const result = computed(() => savedComparison.value?.result)
const loading = ref(false)
const error = ref('')
const imageError = ref('')
const imageVisible = ref(false)
const figure = shallowRef<{ url: string; caption: string }>()
const history = shallowRef<Awaited<ReturnType<typeof listProcessComparisons>>['records']>([])
const historyLoading = ref(false)
const historyMore = ref(false)
const historyError = ref('')
let request = 0
let historyRequest = 0
let pendingId = ''

const sourceRoute = (source: { libraryId: string; knowledgeId: string }) => ({
  name: 'knowledgeBaseDetail',
  params: { kbId: source.libraryId },
  query: { knowledge_id: source.knowledgeId },
})

function message(failure: unknown, fallback: string) {
  const detail = (failure as { message?: unknown } | null)?.message
  return typeof detail === 'string' && detail.trim() ? detail : fallback
}

function closeImage() {
  if (figure.value) URL.revokeObjectURL(figure.value.url)
  figure.value = undefined
  imageVisible.value = false
}

function clearResult() {
  request++
  pendingId = ''
  savedComparison.value = undefined
  loading.value = false
  error.value = ''
  imageError.value = ''
  closeImage()
}

watch([demand, process], clearResult, { flush: 'sync' })
watch(() => props.initialDemand, value => {
  if (value) {
    process.value = ''
    demand.value = value
  }
})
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
    resultHeading.value?.focus()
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

function openImage(image: { data: string; caption: string }) {
  closeImage()
  imageError.value = ''
  try {
    const [header, encoded] = image.data.split(',', 2)
    const mime = header === 'data:image/png;base64' ? 'image/png' : 'image/jpeg'
    const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0))
    const signature = mime === 'image/png' ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255]
    if (!signature.every((byte, i) => bytes[i] === byte)) throw new Error('无法识别图片格式')
    figure.value = { url: URL.createObjectURL(new Blob([bytes], { type: mime })), caption: image.caption }
    imageVisible.value = true
  } catch {
    imageError.value = '这张图片无法打开。可在知识库资料中核对附件。'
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
    <p v-if="imageError" role="alert" class="comparison-message">{{ imageError }}</p>
    <template v-if="result">
      <header class="ucip-panel comparison-panel">
        <div class="comparison-header">
          <div>
            <h3 ref="resultHeading" tabindex="-1">{{ result.process === 'deposition' ? '成膜' : '刻蚀' }}历史案例（{{ result.cases.length }}）</h3>
            <p v-if="savedComparison" class="muted">已保存 · {{ new Date(savedComparison.createdAt).toLocaleString('zh-CN') }} · 仅本人可见</p>
          </div>
          <RouterLink v-if="savedComparison?.knowledgeId && result.process !== 'deposition'" class="source-link" :to="sourceRoute(savedComparison)">查看知识库文档</RouterLink>
        </div>
        <p v-if="result.message" class="muted" role="status">{{ result.message }}</p>
        <p v-if="result.targets.length && result.cases.length" class="muted">
          下表对照已识别的指标。结果基于历史样品，适用性需结合当前样品结构和试验条件确认。
        </p>
      </header>

      <article v-for="{ item, rows, contextIssue } in result.cases" :key="item.id" class="ucip-panel comparison-panel">
        <h3>{{ item.materialLabel }} · {{ item.model }}</h3>
        <p class="comparison-context">{{ [item.application, item.configuration].filter(Boolean).join(' · ') }}</p>
        <RouterLink v-if="item.source" class="source-link" :to="sourceRoute(item.source)">
          查看原文 · PDF 第 {{ item.source.page }} 页 · {{ item.source.reference }}
        </RouterLink>
        <p v-if="contextIssue" class="comparison-message">请核对客户指定的工艺、机台、尺寸或样品条件。</p>
        <div v-if="rows.length" class="comparison-table" tabindex="0" role="region" :aria-label="`${item.material} 工艺对照`">
          <table>
            <thead><tr><th scope="col">指标</th><th scope="col">客户要求</th><th scope="col">历史实测</th><th scope="col">数值核对</th></tr></thead>
            <tbody>
              <tr v-for="row in rows" :key="row.id">
                <th scope="row">{{ row.label }}</th>
                <td>{{ row.target || '—' }}</td>
                <td>{{ row.observed || '—' }}</td>
                <td>
                  <strong :class="row.judgment.tone">{{ row.judgment.label }}</strong>
                  <small v-if="row.judgment.detail">{{ row.judgment.detail }}</small>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <details v-if="item.historicalRequirements" class="history-requirements">
          <summary>查看该案例的历史客户要求</summary>
          <p>{{ item.historicalRequirements }}</p>
        </details>
        <div v-if="item.pictures.length" class="case-figures">
          <h4>样品图与截面图</h4>
          <div class="figure-grid">
            <figure v-for="(image, index) in item.pictures" :key="index">
              <button type="button" class="figure-button" :aria-label="`放大附图 ${index + 1}：${image.caption}`" @click="openImage(image)">
                <img :src="image.data" :alt="image.caption" loading="lazy" decoding="async">
              </button>
              <figcaption>{{ image.caption }}</figcaption>
            </figure>
          </div>
        </div>
      </article>
    </template>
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
    <t-dialog v-model:visible="imageVisible" header="样品图与截面图" width="min(960px, 92vw)" :footer="false" destroy-on-close @closed="closeImage">
      <figure v-if="figure" class="image-preview">
        <img :src="figure.url" :alt="figure.caption">
        <figcaption>{{ figure.caption }}</figcaption>
      </figure>
    </t-dialog>
  </section>
</template>

<style scoped>
.process-comparison { display: grid; gap: 14px; min-width: 0; }
.comparison-panel { min-width: 0; padding: clamp(14px, 2.5vw, 24px); }
h2, h3, h4 { margin: 0; }
h2 { font-size: 23px; }
h3 { font-size: 18px; }
p { margin: 8px 0 0; }
.muted, .comparison-context, small { color: var(--muted); }
.comparison-input { display: grid; gap: 6px; margin: 16px 0; font-weight: 650; }
select { width: fit-content; padding: 8px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; font-weight: 400; }
textarea { width: 100%; box-sizing: border-box; padding: 10px 12px; resize: vertical; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; font-weight: 400; }
.comparison-header { display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; }
.source-link, summary { color: var(--teal); }
summary { cursor: pointer; }
.comparison-message, .warning { color: light-dark(#885020, #f1c180); }
.positive { color: var(--teal); }
.comparison-table { overflow-x: auto; margin-top: 12px; }
table { width: 100%; min-width: 650px; border-collapse: collapse; }
th, td { padding: 9px 12px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
thead { background: var(--ucip-tint); }
td small { display: block; margin-top: 4px; }
.history-requirements, .case-figures { margin-top: 14px; }
.history-requirements p { white-space: pre-wrap; }
.case-figures { display: grid; gap: 8px; }
.figure-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 320px)); gap: 12px; }
.figure-grid figure { min-width: 0; margin: 0; }
.figure-grid figcaption { margin-top: 6px; color: var(--muted); font-size: 13px; }
.figure-button { display: block; width: 100%; padding: 0; border: 1px solid var(--border); border-radius: 8px; background: var(--ucip-paper); cursor: zoom-in; overflow: hidden; }
.figure-button img { display: block; width: 100%; height: 160px; object-fit: contain; }
.comparison-history { display: grid; gap: 8px; list-style: none; margin: 12px 0; padding: 0; }
.history-item { display: grid; gap: 4px; width: 100%; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
.history-item:disabled { opacity: .65; cursor: default; }
.history-item span { color: var(--muted); font-size: 13px; }
.history-excerpt { overflow-wrap: anywhere; }
.image-preview { margin: 0; text-align: center; }
.image-preview img { display: block; max-width: 100%; max-height: 68vh; margin: 0 auto; object-fit: contain; }
.image-preview figcaption { margin-top: 9px; }
</style>
