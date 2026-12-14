<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import ChatReferenceSourceView from '@/components/ChatReferenceSourceView.vue'
import type { ReferenceSourceTarget } from '@/utils/referenceSources'
import { comparisonRowGroups, metricLabel, type ProcessComparisonResult, type ProcessKind } from './processComparison'

const props = defineProps<{
  result: ProcessComparisonResult
  source?: { libraryId: string; knowledgeId: string }
  process?: ProcessKind
}>()
const cases = computed(() => props.result.cases.map(entry => ({
  ...entry, groups: comparisonRowGroups(props.result.targets, entry),
})))
const imageError = ref('')
const imageVisible = ref(false)
const evidenceVisible = ref(false)
const evidenceSource = shallowRef<ReferenceSourceTarget>()
const figure = shallowRef<{ url: string; caption: string }>()
onBeforeUnmount(closeImage)

const sourceRoute = (source: { libraryId: string; knowledgeId: string }) => ({
  name: 'knowledgeBaseDetail',
  params: { kbId: source.libraryId },
  query: { knowledge_id: source.knowledgeId },
})

function closeImage() {
  if (figure.value) URL.revokeObjectURL(figure.value.url)
  figure.value = undefined
  imageVisible.value = false
}

function openEvidence(source: ReferenceSourceTarget) {
  evidenceSource.value = source
  evidenceVisible.value = true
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
  <div class="comparison-results">
    <p v-if="imageError" role="alert" class="comparison-message">{{ imageError }}</p>
    <header class="ucip-panel comparison-panel">
      <div class="comparison-header">
        <div>
          <h3>{{ (process ?? result.process) === 'deposition' ? '成膜' : '刻蚀' }}历史案例（{{ result.cases.length }}）</h3>
        </div>
        <RouterLink v-if="source?.knowledgeId && (process ?? result.process) !== 'deposition'" class="source-link" :to="sourceRoute(source)">查看知识库文档</RouterLink>
      </div>
      <p v-if="result.message" class="muted" role="status">{{ result.message }}</p>
      <details v-if="result.requirement" class="history-requirements">
        <summary>查看提取的材料、样品条件和需求原文</summary>
        <p>材料 {{ result.requirement.material }}</p>
        <p v-if="result.requirement.conditions.length">样品与量测条件 {{ result.requirement.conditions.join(' · ') }}</p>
        <p>{{ result.requirement.quote }}</p>
      </details>
      <p v-if="result.targets.length && result.cases.length" class="muted">
        下表先核对客户要求，再列出该案例的补充实测。适用性需结合当前样品结构和试验条件确认。
      </p>
    </header>

    <section v-if="result.followUp?.length" class="ucip-panel comparison-panel">
      <h4>缺项补查</h4>
      <p class="muted">以下实测按资料分别列出，适用性需结合各自试验条件确认。</p>
      <ul class="follow-up-list">
        <li v-for="item in result.followUp" :key="item.targetIndex">
          <strong>{{ metricLabel(result.targets[item.targetIndex].id) }}</strong>
          <span class="muted"> · {{ result.targets[item.targetIndex].quote }}</span>
          <p v-if="item.status === 'not_searched'" class="muted">本轮未补查此项。</p>
          <p v-else-if="item.status === 'unavailable'" class="comparison-message">部分补查资料暂不可用。</p>
          <p v-else-if="!item.evidence.length" class="muted">仍缺少同条件的可核对实测。</p>
          <div v-for="(entry, index) in item.evidence" :key="index" class="follow-up-evidence">
            <p>{{ entry.quote }}</p>
            <p v-if="entry.conditions" class="muted">{{ entry.conditions }}</p>
            <p><strong :class="entry.judgment.tone">{{ entry.judgment.label }}</strong>
              <span v-if="entry.judgment.detail" class="muted"> · {{ entry.judgment.detail }}</span>
            </p>
            <button type="button" class="source-link evidence-link" @click="openEvidence(entry.source)">
              查看原文<span v-if="entry.source.title || entry.source.fileName"> · {{ entry.source.title || entry.source.fileName }}</span>
            </button>
          </div>
        </li>
      </ul>
    </section>

    <article v-for="{ item, groups, contextIssue } in cases" :key="item.id" class="ucip-panel comparison-panel">
      <h4>{{ item.materialLabel }} · {{ item.model }}</h4>
      <p class="comparison-context">{{ [item.application, item.configuration].filter(Boolean).join(' · ') }}</p>
      <RouterLink v-if="item.source" class="source-link" :to="sourceRoute(item.source)">
        查看原文 · PDF 第 {{ item.source.page }} 页 · {{ item.source.reference }}
      </RouterLink>
      <p v-if="contextIssue" class="comparison-message">请核对客户指定的工艺、机台、尺寸或样品条件。</p>
      <div v-if="groups.length" class="comparison-table" tabindex="0" role="region" :aria-label="`${item.material} 工艺对照`">
        <table>
          <thead><tr><th scope="col">指标</th><th scope="col">客户要求</th><th scope="col">历史实测</th><th scope="col">数值核对</th></tr></thead>
          <tbody v-for="group in groups" :key="group.key">
            <tr v-if="group.label" class="comparison-group"><th scope="rowgroup" colspan="4">{{ group.label }}</th></tr>
            <tr v-for="row in group.rows" :key="row.id">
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
        <h5>样品图与截面图</h5>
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
    <t-dialog v-model:visible="imageVisible" header="样品图与截面图" width="min(960px, 92vw)" :footer="false" destroy-on-close @closed="closeImage">
      <figure v-if="figure" class="image-preview">
        <img :src="figure.url" :alt="figure.caption">
        <figcaption>{{ figure.caption }}</figcaption>
      </figure>
    </t-dialog>
    <t-dialog v-model:visible="evidenceVisible" header="实测资料来源" width="min(960px, 92vw)" :footer="false" destroy-on-close>
      <ChatReferenceSourceView v-if="evidenceVisible && evidenceSource" :target="evidenceSource" active />
    </t-dialog>
  </div>
</template>

<style scoped>
.comparison-results { display: grid; gap: 14px; min-width: 0; }
h3, h4, h5 { margin: 0; }
h3 { font-size: 18px; }
h4 { font-size: 17px; }
h5 { font-size: inherit; }
.comparison-panel { min-width: 0; padding: clamp(14px, 2.5vw, 24px); }
p { margin: 8px 0 0; }
.muted, .comparison-context, small { color: var(--muted); }
.comparison-header { display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; }
.source-link, summary { color: var(--teal); }
.follow-up-list { display: grid; gap: 12px; padding-inline-start: 22px; }
.follow-up-evidence { margin-top: 8px; padding-inline-start: 12px; border-inline-start: 2px solid var(--border); }
.evidence-link { padding: 4px 0; border: 0; background: transparent; cursor: pointer; text-align: start; }
summary { cursor: pointer; }
.comparison-message, .warning { color: light-dark(#885020, #f1c180); }
.positive { color: var(--teal); }
.comparison-table { overflow-x: auto; margin-top: 12px; }
table { width: 100%; min-width: 650px; border-collapse: collapse; }
th, td { padding: 9px 12px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
thead { background: var(--ucip-tint); }
.comparison-group { background: var(--ucip-paper); color: var(--muted); }
td small { display: block; margin-top: 4px; }
.history-requirements, .case-figures { margin-top: 14px; }
.history-requirements p { white-space: pre-wrap; }
.case-figures { display: grid; gap: 8px; }
.figure-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 320px)); gap: 12px; }
.figure-grid figure { min-width: 0; margin: 0; }
.figure-grid figcaption { margin-top: 6px; color: var(--muted); font-size: 13px; }
.figure-button { display: block; width: 100%; padding: 0; border: 1px solid var(--border); border-radius: 8px; background: var(--ucip-paper); cursor: zoom-in; overflow: hidden; }
.figure-button img { display: block; width: 100%; height: 160px; object-fit: contain; }
.image-preview { margin: 0; text-align: center; }
.image-preview img { display: block; max-width: 100%; max-height: 68vh; margin: 0 auto; object-fit: contain; }
.image-preview figcaption { margin-top: 9px; }
</style>
