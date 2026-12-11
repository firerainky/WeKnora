<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { previewKnowledgeFile, searchKnowledge } from '@/api/knowledge-base'
import DocumentPreview from '@/components/document-preview.vue'
import { useAuthStore } from '@/stores/auth'
import type { SourceLocateRequest } from '@/utils/sourceLocator'
import CustomerInsightsHeader from './CustomerInsightsHeader.vue'
import { experimentResult, field, readEtchingExperiments, type Experiment, type WorkbookRow } from './etchingExperiments'

type KnowledgeWorkbook = {
  id: string
  file_name: string
  knowledge_base_name?: string
  folder_path?: string
  updated_at?: string
}

const defaultWorkbookQuery = '刻蚀实验'
const workbookPageSize = 25
const auth = useAuthStore()
const loaded = shallowRef<{ name: string; blob: Blob; data: ReturnType<typeof readEtchingExperiments> }>()
const busy = ref(false)
const error = ref('')
const pickerOpen = ref(false)
const workbookQuery = ref(defaultWorkbookQuery)
const workbookResults = shallowRef<KnowledgeWorkbook[]>()
const moreWorkbooks = ref(false)
const search = ref('')
const material = ref('')
const selected = ref<number[]>([])
const source = shallowRef<WorkbookRow>()
const preview = ref(false)
const previewOpened = ref(false)
let request = 0

const experiments = computed(() => loaded.value?.data.experiments ?? [])
const materials = computed(() => [...new Set(experiments.value.map(item => field(item.source, '材料')).filter(Boolean))].sort())
const filtered = computed(() => {
  const terms = search.value.normalize('NFKC').trim().toLowerCase().split(/\s+/).filter(Boolean)
  return experiments.value.filter(item => {
    if (material.value && field(item.source, '材料') !== material.value) return false
    const searchable = Object.values(item.source.fields).join(' ').normalize('NFKC').toLowerCase()
    return terms.every(term => searchable.includes(term))
  })
})
const compared = computed(() => selected.value.flatMap(row => experiments.value.find(item => item.source.row === row) ?? []))
const locate = computed<SourceLocateRequest | undefined>(() => {
  if (!source.value || !previewOpened.value) return
  const { sheet, row } = source.value
  return { token: 1, quotes: [], locators: [], spreadsheetRow: { sheet, row } }
})
const measurement = (item: Experiment, name: string) => item.measurements.length === 1 ? field(item.measurements[0], name) : ''
const demandLabel = (item: Experiment) => [item.demandId, item.version && `v${item.version}`].filter(Boolean).join(' · ')
const metricRows: { label: string; read: (item: Experiment) => string }[] = [
  { label: '材料', read: item => field(item.source, '材料') },
  { label: '机台', read: item => field(item.source, '设备型号') },
  { label: '样品及图形', read: item => measurement(item, '样品及图形') },
  { label: '条件标识', read: item => measurement(item, '条件标识（虚构）') || measurement(item, '条件标识') },
  { label: '需求版本', read: item => [demandLabel(item), item.demandStatus].filter(Boolean).join(' · ') },
  { label: '历史客户规格', read: item => item.demand ? field(item.demand, '客户 Spec 原文') || field(item.demand, '客户 Spec 原文（模拟）') : field(item.source, '要求') },
  { label: '刻蚀速率', read: item => experimentResult(item.source, 'Rate', '速率单位') },
  { label: '刻蚀深度', read: item => experimentResult(item.source, 'Etched Depth', '深度单位') },
  { label: '选择比', read: item => field(item.source, 'Selectivity') },
  { label: '选择比分母材料', read: item => measurement(item, '掩膜／分母材料') },
  { label: '侧壁角度', read: item => field(item.source, 'SideWall Angle') },
  { label: '均匀性', read: item => field(item.source, '均匀性') },
  { label: '均匀性口径', read: item => measurement(item, '均匀性口径') },
  { label: '测量范围／测点', read: item => measurement(item, '测量范围／测点') },
]

function reset() {
  request++
  loaded.value = undefined
  selected.value = []
  material.value = ''
  search.value = ''
  error.value = ''
  pickerOpen.value = false
  workbookQuery.value = defaultWorkbookQuery
  workbookResults.value = undefined
  moreWorkbooks.value = false
  busy.value = false
  preview.value = false
  previewOpened.value = false
  source.value = undefined
}
watch([() => auth.effectiveTenantId, () => auth.currentUserId], reset)
onBeforeUnmount(reset)

async function load(read: () => Promise<{ name: string; blob: Blob }>) {
  const id = ++request
  busy.value = true
  error.value = ''
  try {
    const { name, blob } = await read()
    if (id !== request) return
    const bytes = await blob.arrayBuffer()
    if (id !== request) return
    const data = readEtchingExperiments(bytes, name)
    reset()
    loaded.value = { name, blob, data }
  } catch (failure) {
    if (id === request) error.value = failure instanceof Error ? failure.message : '读取工作簿失败。'
  } finally {
    if (id === request) busy.value = false
  }
}

async function findWorkbooks() {
  const keyword = workbookQuery.value.trim()
  if (!keyword || busy.value) return
  const id = ++request
  pickerOpen.value = true
  workbookResults.value = undefined
  moreWorkbooks.value = false
  error.value = ''
  busy.value = true
  try {
    const result = await searchKnowledge(keyword, 0, workbookPageSize, ['xlsx'])
    if (id !== request) return
    const files = result.data ?? []
    if (!Array.isArray(files)) throw new Error('知识库没有返回工作簿列表。')
    workbookResults.value = files.filter((item: KnowledgeWorkbook) => item.id && /\.xlsx$/i.test(item.file_name))
    moreWorkbooks.value = result.has_more === true
  } catch (failure) {
    if (id === request) error.value = failure instanceof Error ? failure.message : '搜索知识库失败。'
  } finally {
    if (id === request) busy.value = false
  }
}

function openWorkbook(file: KnowledgeWorkbook) {
  void load(async () => ({ name: file.file_name, blob: await previewKnowledgeFile(file.id) }))
}

function loadLocal(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) void load(async () => ({ name: file.name, blob: file }))
}

function toggleComparison(row: number) {
  if (selected.value.includes(row)) selected.value = selected.value.filter(item => item !== row)
  else if (selected.value.length < 4) selected.value = [...selected.value, row]
}

function openSource(row: WorkbookRow) {
  source.value = row
  preview.value = true
}
</script>

<template>
  <main class="ucip-page">
    <div class="ucip-workspace">
      <CustomerInsightsHeader />
      <section class="ucip-cover">
        <div>
          <h2>刻蚀实验</h2>
          <p>按材料、机台或试验编号查找实验，核对历史需求版本和原始测量记录。</p>
        </div>
        <div class="file-actions">
          <button type="button" class="ucip-cover-action" :disabled="busy" :aria-expanded="pickerOpen"
            aria-controls="experiment-workbook-picker" @click="pickerOpen ? pickerOpen = false : findWorkbooks()">从知识库选取</button>
          <label>选择本地工作簿<input type="file" accept=".xlsx" :disabled="busy" @change="loadLocal"></label>
        </div>
      </section>

      <section v-if="pickerOpen" id="experiment-workbook-picker" class="ucip-panel experiment-panel" aria-label="搜索知识库工作簿">
        <form class="file-actions workbook-search" @submit.prevent="findWorkbooks">
          <label>工作簿名称
            <input v-model="workbookQuery" type="search" :disabled="busy" placeholder="输入文件名的一部分">
          </label>
          <button type="submit" :disabled="busy || !workbookQuery.trim()">搜索</button>
        </form>
        <template v-if="workbookResults">
          <ul v-if="workbookResults.length" class="unlinked">
            <li v-for="file in workbookResults" :key="file.id">
              <button type="button" class="source-link" :disabled="busy" @click="openWorkbook(file)">{{ file.file_name }}</button>
              <span>{{ [file.knowledge_base_name, file.folder_path, file.updated_at && new Date(file.updated_at).toLocaleString('zh-CN')].filter(Boolean).join(' · ') }}</span>
            </li>
          </ul>
          <p v-else role="status">当前工作空间没有匹配的工作簿。可改用原表文件名的其他关键词，或选择本地工作簿。</p>
          <p v-if="moreWorkbooks">还有更多匹配项。可用更具体的关键词查找版本。</p>
        </template>
      </section>
      <p v-if="busy" role="status">正在查找或读取工作簿…</p>
      <p v-if="error" role="alert">{{ error }}</p>

      <template v-if="loaded">
        <section class="ucip-panel experiment-panel">
          <div class="experiment-toolbar">
            <div>
              <h3>{{ loaded.name }}</h3>
              <p v-if="loaded.data.simulated" class="sample-warning" role="status">工作簿含模拟数据 · 仅供功能验证</p>
            </div>
            <label>搜索实验<input v-model="search" type="search" placeholder="客户、试验编号、机台或需求编号"></label>
            <label>材料
              <select v-model="material">
                <option value="">全部材料</option>
                <option v-for="name in materials" :key="name">{{ name }}</option>
              </select>
            </label>
          </div>
          <p>{{ filtered.length }} / {{ experiments.length }} 条实验 · 已选 {{ selected.length }} / 4 条</p>
          <div v-if="filtered.length" class="table-scroll" tabindex="0" role="region" aria-label="实验记录">
            <table>
              <thead><tr><th scope="col">对照</th><th scope="col">试验编号</th><th scope="col">材料</th><th scope="col">机台</th><th scope="col">需求版本</th><th scope="col">数据性质 / 审核</th><th scope="col">原表</th></tr></thead>
              <tbody>
                <tr v-for="item in filtered" :key="item.source.row">
                  <td><input type="checkbox" :aria-label="`对照 ${item.id}（第 ${item.source.row} 行）`"
                    :checked="selected.includes(item.source.row)" :disabled="selected.length >= 4 && !selected.includes(item.source.row)" @change="toggleComparison(item.source.row)"></td>
                  <th scope="row">{{ item.id }}</th>
                  <td>{{ field(item.source, '材料') || '—' }}</td>
                  <td>{{ field(item.source, '设备型号') || '—' }}</td>
                  <td>{{ demandLabel(item) || item.demandStatus }}</td>
                  <td>{{ [field(item.source, '数据性质'), field(item.source, '审核状态')].filter(Boolean).join(' · ') || '—' }}</td>
                  <td><button type="button" class="source-link" @click="openSource(item.source)">第 {{ item.source.row }} 行</button></td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else>{{ experiments.length ? '当前筛选没有匹配记录。' : '工作簿中没有带试验编号的记录。' }}</p>
        </section>

        <section v-if="compared.length" class="ucip-panel experiment-panel">
          <div class="experiment-toolbar">
            <h3>实验对照</h3>
            <button type="button" class="source-link" @click="selected = []">清空选择</button>
          </div>
          <p>指标采用原表数值与单位。对比时请核对样品、试验条件和测量口径。</p>
          <div class="table-scroll" tabindex="0" role="region" aria-label="实验对照结果">
            <table>
              <thead><tr><th scope="col">字段</th><th v-for="item in compared" :key="item.source.row" scope="col">{{ item.id }} · 第 {{ item.source.row }} 行</th></tr></thead>
              <tbody>
                <tr v-for="metric in metricRows" :key="metric.label">
                  <th scope="row">{{ metric.label }}</th>
                  <td v-for="item in compared" :key="item.source.row">{{ metric.read(item) || '—' }}</td>
                </tr>
                <tr>
                  <th scope="row">关联原表</th>
                  <td v-for="item in compared" :key="item.source.row">
                    <button v-for="row in [item.source, ...(item.demand ? [item.demand] : []), ...item.measurements]"
                      :key="`${row.sheet}:${row.row}`" type="button" class="source-link source-row"
                      @click="openSource(row)">{{ row.sheet }} · 第 {{ row.row }} 行</button>
                    <span v-if="!item.measurements.length" class="source-row">无可关联的测量明细</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section v-if="loaded.data.unlinkedDemands.length" class="ucip-panel experiment-panel">
          <h3>待关联的需求版本</h3>
          <ul class="unlinked">
            <li v-for="item in loaded.data.unlinkedDemands" :key="item.row">
              <button type="button" class="source-link" @click="openSource(item)">
                {{ field(item, '需求编号') }} · v{{ field(item, '版本') }} · 第 {{ item.row }} 行
              </button>
              <span>{{ [field(item, '客户名'), field(item, '目标材料')].filter(Boolean).join(' · ') }}</span>
            </li>
          </ul>
        </section>
      </template>
    </div>

    <t-dialog v-model:visible="preview" :header="source && `${loaded?.name} · ${source.sheet} · 第 ${source.row} 行`"
      width="min(960px, 92vw)" :footer="false" destroy-on-close @opened="previewOpened = true" @before-close="previewOpened = false">
      <div v-if="preview && loaded && source" class="preview-content">
        <DocumentPreview :key="`${source.sheet}:${source.row}`" :source-blob="loaded.blob" file-type="xlsx"
          :file-name="loaded.name" active source-mode fill-height :locate="locate" />
      </div>
    </t-dialog>
  </main>
</template>

<style scoped>
.file-actions, .experiment-toolbar { display: flex; flex-wrap: wrap; align-items: end; gap: 12px; }
.file-actions label, .experiment-toolbar label { display: grid; gap: 5px; font-weight: 600; }
.experiment-toolbar > :first-child { flex: 1 0 auto; }
.experiment-toolbar :is(input, select), .workbook-search :is(input, button) { max-width: 100%; padding: 7px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); color: var(--ink); }
.experiment-panel { min-width: 0; padding: clamp(12px, 2vw, 24px); }
h3 { margin: 0; }
.sample-warning { color: light-dark(#894704, #ffd29e); font-weight: 650; }
.table-scroll { overflow: auto; }
table { width: 100%; min-width: 610px; border-collapse: collapse; }
th, td { padding: 9px 12px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
thead { background: var(--ucip-tint); }
.source-link { border: 0; padding: 0; background: transparent; color: var(--teal); cursor: pointer; font: inherit; text-align: left; text-decoration: underline; }
.source-row { display: block; margin-bottom: 4px; }
.unlinked { padding-left: 20px; }
.unlinked span { margin-left: 8px; }
.preview-content { height: min(68vh, 680px); }
</style>
