<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { knowledgeSemanticSearch, listKnowledgeBases, listKnowledgeFiles, previewKnowledgeFile } from '@/api/knowledge-base'
import ChatReferenceSourceView from '@/components/ChatReferenceSourceView.vue'
import DocumentPreview from '@/components/document-preview.vue'
import { useAuthStore } from '@/stores/auth'
import type { KnowledgeReferenceLike, ReferenceSourceTarget } from '@/utils/referenceSources'
import type { SourceLocateRequest } from '@/utils/sourceLocator'
import { normalizeCompany, rankLeadLabels, readSemiconLeads, type SemiconLead } from './semiconLeads'

const sourceNames = {
  leads: 'SEMICON_2026 线索',
  reports: 'UCH 营业报告',
  meetings: '专家会议',
  capabilities: 'ULVAC设备工艺能力库',
} as const
const workbookName = 'SEMICON_CHINA_2026_引合案件登録表_20260403110842.xlsx'
const tabs = [
  { id: 'customers', label: '客户档案' },
  { id: 'trends', label: '需求趋势' },
  { id: 'research', label: '研发洞察' },
] as const
type EvidenceKind = 'reports' | 'meetings' | 'capabilities'
type SourceKind = keyof typeof sourceNames
type Evidence = { kind: EvidenceKind; items: KnowledgeReferenceLike[]; message: string }

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()
const sources = ref<Partial<Record<SourceKind, string>>>({})
const leads = ref<SemiconLead[]>([])
const workbookBlob = ref<Blob>()
const isLoading = ref(false)
const loadError = ref('')
const search = ref('')
const evidence = ref<Evidence[]>([])
const isSearching = ref(false)
const chosenRow = ref<SemiconLead>()
const chosenReference = ref<ReferenceSourceTarget>()
const previewVisible = ref(false)
let loadVersion = 0
let searchVersion = 0

const activeTab = computed(() => tabs.find(tab => tab.id === route.query.tab)?.id ?? 'customers')
const selectedCompanyKey = computed(() => typeof route.query.customer === 'string' ? route.query.customer : '')
const companies = computed(() => {
  const byName = new Map<string, { key: string; name: string; leads: SemiconLead[] }>()
  for (const lead of leads.value) {
    const key = normalizeCompany(lead.company)
    const existing = byName.get(key)
    if (existing) existing.leads.push(lead)
    else byName.set(key, { key, name: lead.company, leads: [lead] })
  }
  return [...byName.values()].sort((a, b) => b.leads.length - a.leads.length || a.name.localeCompare(b.name))
})
const selectedCompany = computed(() => companies.value.find(company => company.key === selectedCompanyKey.value))
const filteredCompanies = computed(() => {
  const query = normalizeCompany(search.value)
  return companies.value.filter(company => !query || company.key.includes(query) ||
    company.leads.some(lead => lead.products.some(product => normalizeCompany(product).includes(query))))
})
const productRanking = computed(() => rankLeadLabels(leads.value, lead => lead.products))
const fieldRanking = computed(() => rankLeadLabels(leads.value, lead => [lead.field]))
const actionRanking = computed(() => rankLeadLabels(leads.value, lead => [lead.action]))
const dates = computed(() => leads.value.map(lead => lead.date).filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date)).sort())
const stats = computed(() => [
  { label: '客户数', value: companies.value.length },
  { label: '商谈记录', value: leads.value.length },
  { label: '有商谈明细的记录', value: leads.value.filter(lead => lead.notes).length },
])
const topic = computed(() => typeof route.query.topic === 'string' &&
  productRanking.value.some(item => item.label === route.query.topic) ? route.query.topic : '')
const topicLeads = computed(() => leads.value.filter(lead =>
  lead.products.some(product => normalizeCompany(product) === normalizeCompany(topic.value))))
const rankings = computed(() => [
  { title: '热门产品', rows: productRanking.value, isProduct: true },
  { title: '应用领域', rows: fieldRanking.value, isProduct: false },
  { title: '计划跟进动作', rows: actionRanking.value, isProduct: false },
])
const rowLocate = computed<SourceLocateRequest | undefined>(() => {
  const lead = chosenRow.value
  if (!lead) return
  return {
    token: 1,
    quotes: [lead.company],
    locators: [{
      type: 'sheet', mapping: 'exact', sheet: lead.sheet, row_start: lead.row, row_end: lead.row, quote: lead.company,
    }],
  }
})

function showTab(tab: typeof tabs[number]['id']) {
  void router.push({ name: 'customerInsights', query: tab === 'customers' ? {} : { tab } })
}

function openCompany(key: string) {
  void router.push({ name: 'customerInsights', query: { customer: key } })
}

function openTopic(label: string) {
  void router.push({ name: 'customerInsights', query: { tab: 'research', topic: label } })
}

async function reload() {
  const version = ++loadVersion
  searchVersion++
  evidence.value = []
  isSearching.value = false
  previewVisible.value = false
  isLoading.value = true
  loadError.value = ''
  leads.value = []
  workbookBlob.value = undefined
  sources.value = {}
  try {
    const available = await listKnowledgeBases()
    if (version !== loadVersion) return
    if (!Array.isArray(available.data)) throw new Error('无法读取当前空间的知识库。')
    for (const kind of Object.keys(sourceNames) as SourceKind[]) {
      const matches = available.data.filter((kb: { name: string }) => kb.name === sourceNames[kind])
      if (matches.length === 1) sources.value[kind] = matches[0].id
    }
    const kb = sources.value.leads
    if (!kb) throw new Error('当前空间需要有一个可访问的「SEMICON_2026 线索」知识库。')
    const files = await listKnowledgeFiles(kb, { page: 1, page_size: 25, keyword: workbookName })
    if (version !== loadVersion) return
    const candidates = (files.data ?? []).filter((file: { file_name: string }) => file.file_name === workbookName)
    if (candidates.length !== 1) throw new Error(`请确认线索库中有一份 ${workbookName}。`)
    const file = candidates[0]
    if (file.parse_status !== 'completed' || file.enable_status !== 'enabled') {
      throw new Error('线索表需完成解析并启用后才能读取。')
    }
    const blob = await previewKnowledgeFile(file.id)
    if (version !== loadVersion) return
    const buffer = await blob.arrayBuffer()
    if (version !== loadVersion) return
    leads.value = readSemiconLeads(buffer)
    workbookBlob.value = blob
  } catch (error) {
    if (version === loadVersion) loadError.value = error instanceof Error ? error.message : '读取线索表失败。'
  } finally {
    if (version === loadVersion) isLoading.value = false
  }
}

async function searchEvidence(kind: EvidenceKind, query: string, company?: string): Promise<Evidence> {
  const kb = sources.value[kind]
  if (!kb) return { kind, items: [], message: '当前空间没有唯一且可访问的同名知识库。' }
  try {
    const response = await knowledgeSemanticSearch({ query, knowledge_base_ids: [kb] })
    if (!response.success || (response.data !== null && !Array.isArray(response.data))) {
      throw new Error('检索响应无效')
    }
    const matches: KnowledgeReferenceLike[] = response.data ?? []
    const companyKey = company ? normalizeCompany(company) : ''
    const seen = new Set<string>()
    const items = matches.filter(item => {
      if (item.knowledge_base_id !== kb || !item.knowledge_id || !item.content?.trim()) return false
      if (companyKey && !normalizeCompany(`${item.knowledge_title ?? ''} ${item.content}`).includes(companyKey)) return false
      const key = `${item.knowledge_id}:${item.content.trim()}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }).slice(0, 4)
    return { kind, items, message: items.length ? '' : '本次检索未找到可展示的证据。' }
  } catch {
    return { kind, items: [], message: '检索失败，请稍后重试。' }
  }
}

async function findEvidence(kinds: EvidenceKind[], query: string, company?: string) {
  if (!query || isSearching.value) return
  const version = ++searchVersion
  isSearching.value = true
  evidence.value = []
  const results = await Promise.all(kinds.map(kind => {
    const customerFilter = kind === 'reports' ? company : undefined
    return searchEvidence(kind, customerFilter || query, customerFilter)
  }))
  if (version !== searchVersion) return
  evidence.value = results
  isSearching.value = false
}

function findCustomerEvidence() {
  const customer = selectedCompany.value
  if (!customer) return
  const query = [...new Set(customer.leads.flatMap(lead => lead.products))].join('、')
  const context = customer.leads.map(lead => lead.notes).filter(Boolean).join('；').slice(0, 500)
  void findEvidence(['reports', 'meetings', 'capabilities'], [query, context].filter(Boolean).join(' ') || customer.name, customer.name)
}

function openRow(lead: SemiconLead) {
  chosenRow.value = lead
  chosenReference.value = undefined
  previewVisible.value = true
}

function openEvidence(item: KnowledgeReferenceLike) {
  if (!item.knowledge_id) return
  chosenRow.value = undefined
  chosenReference.value = {
    knowledgeId: item.knowledge_id,
    knowledgeBaseId: item.knowledge_base_id,
    chunkId: item.source_chunk_id || item.id,
    title: item.knowledge_title,
    fileName: item.knowledge_filename,
    content: item.content,
    locators: item.source_locators,
    chunkType: item.chunk_type,
  }
  previewVisible.value = true
}

const evidenceLabels: Record<EvidenceKind, string> = {
  reports: '包含客户名称的营业记录',
  meetings: '相关专家会议',
  capabilities: '相关设备与工艺能力',
}

watch(() => auth.effectiveTenantId, reload, { immediate: true })
watch([activeTab, selectedCompanyKey, topic], () => {
  searchVersion++
  isSearching.value = false
  evidence.value = []
  previewVisible.value = false
})
</script>

<template>
  <main class="insights">
    <div class="workspace">
      <header class="heading">
        <div>
          <p class="eyebrow">UCIP · ULVAC Customer Intelligence Platform</p>
          <h1>客户洞察</h1>
          <p>SEMICON China 2026 商谈线索<span v-if="dates.length"> · {{ dates[0] }} 至 {{ dates[dates.length - 1] }}</span></p>
        </div>
        <t-button variant="outline" :loading="isLoading" @click="reload">刷新资料</t-button>
      </header>

      <nav class="tabs" aria-label="客户洞察页面">
        <button v-for="tab in tabs" :key="tab.id" type="button" :aria-current="activeTab === tab.id ? 'page' : undefined"
          @click="showTab(tab.id)">{{ tab.label }}</button>
      </nav>

      <section v-if="isLoading" class="card state" role="status">正在读取线索原表…</section>
      <section v-else-if="loadError" class="card state" role="alert">{{ loadError }}</section>
      <section v-else-if="!leads.length" class="card state">线索表中没有可用的商谈记录。</section>

      <template v-else-if="activeTab === 'customers'">
        <div v-if="selectedCompany" class="detail">
          <section class="card">
            <t-button variant="text" @click="showTab('customers')">← 返回客户列表</t-button>
            <h2>{{ selectedCompany.name }}</h2>
            <p class="muted">{{ selectedCompany.leads.length }} 条展会商谈记录</p>
            <article v-for="lead in selectedCompany.leads" :key="lead.id" class="record">
              <div class="record-header">
                <strong>{{ lead.date || '日期待确认' }}</strong>
                <button class="link" type="button" @click="openRow(lead)">{{ lead.sheet }} · 第 {{ lead.row }} 行</button>
              </div>
              <p v-if="lead.products.length" class="products">{{ lead.products.join('、') }}</p>
              <p class="excerpt">{{ lead.notes || '暂无商谈明细' }}</p>
              <p v-if="lead.action" class="muted">原表计划动作 · {{ lead.action }}</p>
            </article>
          </section>
          <section class="card">
            <h2>跟进与技术证据</h2>
            <p class="muted">营业记录按客户名核对。专家会议及设备工艺按商谈主题检索，供进一步确认。</p>
            <t-button theme="primary" :loading="isSearching" @click="findCustomerEvidence">检索关联资料</t-button>
            <div v-for="group in evidence" :key="group.kind" class="evidence">
              <h3>{{ evidenceLabels[group.kind] }}</h3>
              <p v-if="group.message" class="muted">{{ group.message }}</p>
              <article v-for="(item, index) in group.items" :key="item.id || index" class="record">
                <button class="link" type="button" @click="openEvidence(item)">{{ item.knowledge_title || item.knowledge_filename || '查看来源' }}</button>
                <p class="excerpt">{{ item.content }}</p>
              </article>
            </div>
          </section>
        </div>
        <section v-else class="card">
          <div class="record-header">
            <h2>客户列表</h2>
            <t-input v-model="search" class="filter" placeholder="按公司或产品筛选" clearable />
          </div>
          <p v-if="selectedCompanyKey" class="muted">当前线索表中未找到该客户。</p>
          <p v-if="!filteredCompanies.length" class="muted">没有匹配的客户。</p>
          <div class="customer-list">
            <button v-for="company in filteredCompanies" :key="company.key" type="button" class="customer"
              @click="openCompany(company.key)">
              <strong>{{ company.name }}</strong>
              <span>{{ company.leads.length }} 条商谈 →</span>
            </button>
          </div>
        </section>
      </template>

      <template v-else-if="activeTab === 'trends'">
        <section class="stats" aria-label="展会线索统计">
          <article v-for="stat in stats" :key="stat.label" class="card stat">
            <h2>{{ stat.label }}</h2>
            <strong>{{ stat.value }}</strong>
          </article>
        </section>
        <p class="muted">按 SEMICON 原表商谈行汇总。一条商谈可以涉及多个产品。</p>
        <div class="rankings">
          <section v-for="ranking in rankings" :key="ranking.title" class="card">
            <h2>{{ ranking.title }}</h2>
            <p v-if="!ranking.rows.length" class="muted">原表暂无此项。</p>
            <div v-for="row in ranking.rows.slice(0, 8)" :key="row.label" class="metric">
              <div class="record-header">
                <button v-if="ranking.isProduct" class="link" type="button" @click="openTopic(row.label)">{{ row.label }}</button>
                <strong v-else>{{ row.label }}</strong>
                <span>{{ row.count }}</span>
              </div>
              <progress :value="row.count" :max="ranking.rows[0].count" :aria-label="row.label" />
            </div>
          </section>
        </div>
      </template>

      <template v-else>
        <div class="detail">
          <section class="card">
            <h2>产品线索主题</h2>
            <p class="muted">选择一个产品，查看涉及它的商谈，再查找专家会议和工艺能力依据。</p>
            <p v-if="!productRanking.length" class="muted">原表没有可供分析的产品。</p>
            <div class="topic-list">
              <button v-for="row in productRanking.slice(0, 12)" :key="row.label" type="button"
                :aria-pressed="row.label === topic" @click="openTopic(row.label)">{{ row.label }} · {{ row.count }}</button>
            </div>
            <template v-if="topic">
              <h3>{{ topic }} · {{ topicLeads.length }} 条商谈</h3>
              <article v-for="lead in topicLeads" :key="lead.id" class="record">
                <div class="record-header">
                  <button class="link" type="button" @click="openCompany(normalizeCompany(lead.company))">{{ lead.company }}</button>
                  <button class="link" type="button" @click="openRow(lead)">第 {{ lead.row }} 行</button>
                </div>
                <p class="excerpt">{{ lead.notes || '暂无商谈明细' }}</p>
              </article>
            </template>
          </section>
          <section class="card">
            <h2>研发参考资料</h2>
            <p class="muted">检索所选产品在专家会议和设备工艺能力库中的原文。</p>
            <t-button theme="primary" :disabled="!topic" :loading="isSearching"
              @click="findEvidence(['meetings', 'capabilities'], topic)">检索技术资料</t-button>
            <div v-for="group in evidence" :key="group.kind" class="evidence">
              <h3>{{ evidenceLabels[group.kind] }}</h3>
              <p v-if="group.message" class="muted">{{ group.message }}</p>
              <article v-for="(item, index) in group.items" :key="item.id || index" class="record">
                <button class="link" type="button" @click="openEvidence(item)">{{ item.knowledge_title || item.knowledge_filename || '查看来源' }}</button>
                <p class="excerpt">{{ item.content }}</p>
              </article>
            </div>
          </section>
        </div>
      </template>
    </div>

    <t-dialog v-model:visible="previewVisible" :header="chosenRow ? `${chosenRow.sheet} · 第 ${chosenRow.row} 行` : '资料来源'"
      width="min(960px, 92vw)" :footer="false" destroy-on-close>
      <div v-if="previewVisible" class="preview">
        <DocumentPreview v-if="chosenRow && workbookBlob" :key="chosenRow.id" :source-blob="workbookBlob"
          file-type="xlsx" :file-name="workbookName" active source-mode fill-height :locate="rowLocate" />
        <ChatReferenceSourceView v-else-if="chosenReference" :target="chosenReference" active />
      </div>
    </t-dialog>
  </main>
</template>

<style scoped>
.insights {
  --ink: var(--td-text-color-primary);
  --muted: var(--td-text-color-secondary);
  --surface: var(--td-bg-color-container);
  --border: var(--td-component-stroke);
  --teal: var(--td-brand-color);
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: var(--td-bg-color-page);
  color: var(--ink);
}
.workspace { max-width: 1480px; margin: 0 auto; padding: clamp(16px, 3vw, 42px); }
.heading, .record-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.heading h1 { margin: 3px 0 6px; font-size: clamp(26px, 4vw, 38px); line-height: 1.2; }
.heading p, .muted { color: var(--muted); }
.heading p { margin: 0; }
.heading .eyebrow { color: var(--teal); font-size: 12px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
.tabs, .topic-list { display: flex; gap: 8px; flex-wrap: wrap; margin: 22px 0; }
.tabs button, .topic-list button, .customer {
  color: var(--ink);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 9px 14px;
  cursor: pointer;
}
.tabs button[aria-current], .topic-list button[aria-pressed="true"] { border-color: var(--teal); color: var(--teal); }
.card { min-width: 0; padding: clamp(14px, 2vw, 24px); border: 1px solid var(--border); border-radius: 16px; background: var(--surface); }
.card h2 { margin: 0 0 8px; font-size: 21px; }
.card h3 { margin: 0 0 8px; font-size: 16px; }
.detail, .stats, .rankings { display: grid; gap: 14px; align-items: start; }
.detail { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.stats, .rankings { grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: stretch; }
.stat strong { display: block; color: var(--teal); font-size: clamp(30px, 5vw, 50px); line-height: 1.2; }
.filter { width: min(280px, 55%); }
.customer-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(210px, 100%), 1fr)); gap: 10px; margin-top: 16px; }
.customer { display: flex; justify-content: space-between; align-items: center; text-align: left; gap: 8px; }
.customer:hover { border-color: var(--teal); }
.customer span { color: var(--muted); white-space: nowrap; font-size: 12px; }
.record { padding: 12px 0; border-top: 1px solid var(--border); overflow-wrap: anywhere; }
.record p { margin: 6px 0 0; }
.record-header strong { min-width: 0; overflow-wrap: anywhere; }
.record-header span { font-variant-numeric: tabular-nums; }
.products, .link { color: var(--teal); }
.link { border: 0; background: transparent; padding: 0; text-align: left; cursor: pointer; }
.link:hover { text-decoration: underline; }
.excerpt { white-space: pre-wrap; }
.evidence { margin-top: 20px; }
.evidence .excerpt { max-height: 9rem; overflow: auto; }
.metric { margin-top: 14px; }
progress { display: block; width: 100%; height: 8px; margin-top: 5px; accent-color: var(--teal); }
.state { text-align: center; }
.preview { height: min(65vh, 680px); min-height: 240px; overflow: auto; }
@media (max-width: 950px) {
  .detail, .rankings { grid-template-columns: 1fr; }
}
@media (max-width: 600px) {
  .stats { grid-template-columns: 1fr; }
}
</style>
