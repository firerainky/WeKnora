<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { batchQueryKnowledge, knowledgeSemanticSearch, listKnowledgeBases, listKnowledgeFiles, previewKnowledgeFile } from '@/api/knowledge-base'
import ChatReferenceSourceView from '@/components/ChatReferenceSourceView.vue'
import DocumentPreview from '@/components/document-preview.vue'
import { useAuthStore } from '@/stores/auth'
import { get, getDown, post } from '@/utils/request'
import type { KnowledgeReferenceLike, ReferenceSourceTarget } from '@/utils/referenceSources'
import type { SourceLocateRequest } from '@/utils/sourceLocator'
import CustomerBrief from './CustomerBrief.vue'
import CustomerInsightsHeader from './CustomerInsightsHeader.vue'
import CustomerOverviewFields from './CustomerOverviewFields.vue'
import CustomerDemandTable from './CustomerDemandTable.vue'
import CustomerTechnicalReview from './CustomerTechnicalReview.vue'
import ProcessComparison from './ProcessComparison.vue'
import { countReviewableDemands } from './customerTechnicalReview'
import { etchingWorkbookName, isEtchingWorkbook, type EtchingWorkbookSource } from './etchingWorkbookReview'
import DemandTrendsPanel from './DemandTrendsPanel.vue'
import { prepareBrief, prepareResearchBrief, useBriefGeneration, useReasoningCustomerBrief, type Brief, type ResearchBriefReference, type Evidence, type EvidenceKind } from './customerBrief'
import { normalizeCompany, readSemiconLeads, type SemiconLead } from './semiconLeads'
import type { SalesReport } from './salesReports'
import { buildCustomerProfile, latestCustomerProgress, type CustomerActivity } from './customerProfile'
import { archivePath, sourceNames, workbookName, type ArchiveFile, type ArchiveState, type ArchivedCompany, type SavedCustomerBrief } from './customerArchive'
import type { TrendSource, TrendState } from './demandTrends'
import { researchQuery, researchTargetBreakdown, sharedResearchIssues, sharedResearchSignals, type ResearchIssue, type ResearchState } from './researchIssues'
import { checkResearchCoverage, type ResearchCoverage } from './researchMetrics'

const trendPath = `${archivePath}/trends`
const researchPath = `${archivePath}/research`
type SourceKind = keyof typeof sourceNames
type SourceFile = { id: string; file_name: string; parse_status: string; enable_status: string }
type ReportFile = { blob: Blob; name: string; type: 'xls' | 'xlsx' }
type RowPreview = Pick<SemiconLead, 'id' | 'company' | 'sheet' | 'row'> & ReportFile

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()
const sources = ref<Partial<Record<SourceKind, string>>>({})
const leads = ref<SemiconLead[]>([])
const workbookBlob = ref<Blob>()
const isLoading = ref(false)
const loadError = ref('')
const leadLoadError = ref('')
const archive = ref<ArchiveState>({ snapshot: null, job: null })
const archiveLoading = ref(false)
const archiveStarting = ref(false)
const archiveError = ref('')
const trends = ref<TrendState>({ snapshot: null, job: null })
const trendsLoading = ref(false)
const trendsStarting = ref(false)
const trendsError = ref('')
const research = ref<ResearchState>({ snapshot: null, job: null })
const researchLoading = ref(false)
const researchStarting = ref(false)
const researchError = ref('')
let researchVersion = 0
let researchTimer: ReturnType<typeof setTimeout> | undefined
const savedBrief = ref<SavedCustomerBrief>()
const loadingSavedBrief = ref(false)
const previewError = ref('')
const search = ref('')
const followUpFilter = ref('')
const evidence = ref<Evidence[]>([])
const isSearching = ref(false)
const brief = ref<Brief>()
const briefReferences = ref<ResearchBriefReference[]>([])
const briefCitations = computed(() => briefReferences.value.map(reference => {
  if ('lead' in reference) return { name: workbookName, sheet: reference.lead.sheet, row: reference.lead.row }
  if ('report' in reference) return {
    name: (savedBrief.value?.files || archive.value.snapshot?.files)?.find(file => file.id === reference.report.documentId)?.name || '营业报告',
    sheet: reference.report.sheet, row: reference.report.row,
  }
  if ('research' in reference) return {
    name: research.value.snapshot?.files.find(file => file.id === reference.research.documentId)?.name || '研发来源',
    sheet: reference.research.sheet, row: reference.research.row,
  }
  return { name: reference.item.knowledge_filename || reference.item.knowledge_title || '知识库资料' }
}))
const briefError = ref('')
const isGenerating = ref(false)
const usesLegacyBrief = ref(false)
const generateBrief = useBriefGeneration()
const generateReasoningBrief = useReasoningCustomerBrief()
const customerBriefStatus = ref('')
const chosenRow = ref<RowPreview>()
const chosenReference = ref<ReferenceSourceTarget>()
const previewVisible = ref(false)
const previewOpened = ref(false)
let loadVersion = 0
let searchVersion = 0
let archiveVersion = 0
let previewVersion = 0
let archiveTimer: ReturnType<typeof setTimeout> | undefined
let trendsTimer: ReturnType<typeof setTimeout> | undefined
let trendsVersion = 0
let briefRequest: AbortController | undefined

const isReviewPage = computed(() => route.name === 'customerInsightTechnicalReview')
const isProcessComparison = computed(() => isReviewPage.value && route.query.review === 'process')
const comparisonDemand = ref('')
function openProcessComparison(demand: string) {
  comparisonDemand.value = demand
  void router.push({ name: 'customerInsightTechnicalReview', query: { ...route.query, review: 'process' } })
}
const selectedCompanyKey = computed(() => typeof route.query.customer === 'string' ? route.query.customer : '')
watch(selectedCompanyKey, () => { comparisonDemand.value = '' })
const isManualReview = computed(() => isReviewPage.value && !selectedCompanyKey.value)
const activeTab = computed(() => {
  const tab = route.query.tab
  if (isManualReview.value) return 'review'
  return !isReviewPage.value && (tab === 'trends' || tab === 'research') ? tab : 'customers'
})
const customerTab = computed(() => isReviewPage.value ? 'review' : route.query.view === 'brief' ? 'brief' : 'profile')
type DirectoryView = 'all' | 'reports' | 'review'
const directoryView = computed<DirectoryView>(() => {
  const source = route.query.source
  return source === 'reports' || source === 'review' ? source : 'all'
})
const companies = computed(() => archive.value.snapshot?.companies ?? [])
const reportCompanyCount = computed(() => companies.value.filter(company => company.reports.length).length)
const reviewCounts = computed(() => new Map(companies.value.map(company => [company.key, countReviewableDemands(company)])))
const reviewCompanyCount = computed(() => [...reviewCounts.value.values()].filter(count => count > 0).length)
const reportRecordCount = computed(() => companies.value.reduce((total, company) => total + company.reports.length, 0))
function directoryFollowUp(company: ArchivedCompany) {
  const overview = company.directoryOverview
  return overview?.customerIndustryType === undefined ? '待分析' : overview.followUpStatus || '待确认'
}
const followUpOptions = computed(() => [...new Set(companies.value.map(directoryFollowUp))].sort((a, b) => a.localeCompare(b, 'zh-CN')))
watch(followUpOptions, options => {
  if (!options.includes(followUpFilter.value)) followUpFilter.value = ''
})
const selectedCompany = computed(() => companies.value.find(company => company.key === selectedCompanyKey.value))
const customerProfile = computed(() => {
  const company = selectedCompany.value
  if (!company) return undefined
  const profile = buildCustomerProfile(company)
  const summaries = new Map(company.activities.map(activity => [activity.source_id, activity]))
  return { ...profile, activities: profile.activities.map(activity => {
    const summary = summaries.get(activity.id)
    return { ...activity, title: summary?.title || activity.title, summary: summary?.summary || '' }
  }) }
})
const filteredCompanies = computed(() => {
  const query = normalizeCompany(search.value)
  return companies.value.filter(company =>
    (directoryView.value !== 'reports' || company.reports.length) &&
    (directoryView.value !== 'review' || reviewCounts.value.get(company.key)) &&
    (!followUpFilter.value || directoryFollowUp(company) === followUpFilter.value) &&
    (!query || company.key.includes(query) ||
      company.leads.some(lead => lead.products.some(product => normalizeCompany(product).includes(query))) ||
      company.reports.some(report => normalizeCompany(report.model).includes(query))))
})
const directoryRows = computed(() => filteredCompanies.value.map(company => ({
  company,
  progress: latestCustomerProgress(company),
  followUp: directoryFollowUp(company),
  reviewCount: reviewCounts.value.get(company.key) ?? 0,
})))
const leadCustomerCount = computed(() => workbookBlob.value && !leadLoadError.value
  ? new Set(leads.value.map(lead => normalizeCompany(lead.company))).size : null)
const researchProduct = ref('')
const researchLimit = ref(20)
const coverage = ref<Record<string, ResearchCoverage & { items: KnowledgeReferenceLike[] }>>({})
const coverageProgress = ref<{ done: number; total: number }>()
let coverageVersion = 0
const rawResearchIssues = computed(() => research.value.snapshot?.issues ?? [])
const researchIssues = computed(() => sharedResearchIssues(rawResearchIssues.value))
const researchProducts = computed(() => [...new Set(rawResearchIssues.value.flatMap(issue => issue.products))].sort())
const filteredRawIssues = computed(() => rawResearchIssues.value.filter(issue =>
  !researchProduct.value || issue.products.includes(researchProduct.value)))
const sharedSignals = computed(() => sharedResearchSignals(filteredRawIssues.value))
const sharedSignalLimit = ref(6)
const filteredIssues = computed(() => researchIssues.value.filter(issue =>
  !researchProduct.value || issue.products.includes(researchProduct.value)))
const visibleIssues = computed(() => filteredIssues.value.slice(0, researchLimit.value))
const checkableIssues = computed(() => visibleIssues.value.filter(canCheckCoverage))
const sharedCustomers = computed(() => new Set(filteredIssues.value.flatMap(issue =>
  issue.demands.map(demand => demand.customerId))).size)
const researchTopic = computed(() => researchIssues.value.find(issue => issue.id === route.query.topic))
const selectedCoverage = computed(() => researchTopic.value && coverage.value[researchTopic.value.id])
const researchReviewGroups = computed(() => [
  { label: '行已收录，部分字段待核对', rows: research.value.snapshot?.reviewSources ?? [] },
  { label: '行暂未收录', rows: research.value.snapshot?.skippedSources ?? [] },
].filter(group => group.rows.length))

const rowLocate = computed<SourceLocateRequest | undefined>(() => {
  const source = chosenRow.value
  if (!source || !previewOpened.value) return
  return { token: 1, quotes: [], locators: [], spreadsheetRow: { sheet: source.sheet, row: source.row } }
})

function showCustomerTab(view: 'profile' | 'brief' | 'review') {
  const query = { customer: selectedCompanyKey.value, source: route.query.source, view: view === 'brief' ? 'brief' : undefined }
  if (view === 'review' || isReviewPage.value) {
    void router.push({ name: view === 'review' ? 'customerInsightTechnicalReview' : 'customerInsights', query })
    return
  }
  void router.replace({ name: 'customerInsights', query })
}

function showDirectory(view: DirectoryView) {
  void router.push({ name: 'customerInsights', query: view === 'all' ? {} : { source: view } })
}

function openTopic(id?: string) {
  void router.push({ name: 'customerInsights', query: { tab: 'research', topic: id } })
}

function sourceLoadMessage(error: unknown, operation: string) {
  const failure = error as { message?: unknown; $httpStatus?: unknown; status?: unknown } | null
  const message = typeof failure?.message === 'string' ? failure.message.trim() : ''
  const status = failure?.$httpStatus ?? failure?.status
  const reason = status === 401 ? '登录已过期，请重新登录。'
    : status === 403 ? '当前账号无权读取该资料，请确认所在工作空间和权限。'
      : status === 404 ? '未找到资料，请确认原文件仍在知识库中。' : message
  if (error instanceof Error && message && typeof status !== 'number') return message
  if (!reason && typeof status !== 'number') return `${operation}。`
  return `${operation}${typeof status === 'number' ? `（HTTP ${status}）` : ''}${reason ? `：${reason}` : '。'}`
}

async function loadLeads(kb: string | undefined) {
  if (!kb) throw new Error('当前空间没有唯一且可访问的「SEMICON_2026 线索」知识库。')
  const files = await listKnowledgeFiles(kb, { page: 1, page_size: 25, keyword: workbookName })
  if (!Array.isArray(files.data)) throw new Error('线索知识库没有返回有效的文件列表。')
  const candidates: SourceFile[] = files.data.filter((file: SourceFile) => file.file_name === workbookName)
  if (candidates.length !== 1) throw new Error(`请确认线索库中有一份 ${workbookName}。`)
  const [file] = candidates
  if (file.parse_status !== 'completed' || file.enable_status !== 'enabled') {
    throw new Error('线索表需完成解析并启用后才能读取。')
  }
  const blob = await previewKnowledgeFile(file.id)
  return { id: file.id, blob, leads: readSemiconLeads(await blob.arrayBuffer()) }
}

async function reload() {
  const version = ++loadVersion
  isLoading.value = true
  loadError.value = ''
  leadLoadError.value = ''
  try {
    const available = await listKnowledgeBases()
    if (version !== loadVersion) return
    if (!Array.isArray(available.data)) throw new Error('无法读取当前空间的知识库。')
    sources.value = {}
    for (const kind of Object.keys(sourceNames) as SourceKind[]) {
      const matches = available.data.filter((kb: { name: string }) => kb.name === sourceNames[kind])
      if (matches.length === 1) sources.value[kind] = matches[0].id
    }
    if (isManualReview.value) return
    try {
      const source = await loadLeads(sources.value.leads)
      if (version !== loadVersion) return
      leads.value = source.leads
      workbookBlob.value = source.blob
    } catch (error) {
      if (version === loadVersion) leadLoadError.value = sourceLoadMessage(error, '读取线索表失败')
    }
  } catch (error) {
    if (version === loadVersion) loadError.value = sourceLoadMessage(error, '读取客户资料失败')
  } finally {
    if (version === loadVersion) isLoading.value = false
  }
}

async function readArchive() {
  clearTimeout(archiveTimer)
  const version = ++archiveVersion
  archiveLoading.value = !archive.value.snapshot
  archiveError.value = ''
  try {
    const response = await get<{ data: ArchiveState }>(archivePath)
    if (version !== archiveVersion) return
    archive.value = response.data
  } catch (error) {
    if (version === archiveVersion) archiveError.value = sourceLoadMessage(error, '读取已发布的客户档案失败')
  } finally {
    if (version === archiveVersion) {
      archiveLoading.value = false
      archiveStarting.value = false
      if (archive.value.job?.state === 'running') archiveTimer = setTimeout(readArchive, 2000)
    }
  }
}

async function startArchive() {
  if (archiveStarting.value || archive.value.job?.state === 'running') return
  archiveStarting.value = true
  archiveError.value = ''
  const version = archiveVersion
  try {
    await post(`${archivePath}/refresh`)
    if (version === archiveVersion) await readArchive()
  } catch (error) {
    if (version === archiveVersion) {
      archiveStarting.value = false
      archiveError.value = sourceLoadMessage(error, '启动后台整理失败')
    }
  }
}

async function readTrends() {
  if (trendsStarting.value) return
  clearTimeout(trendsTimer)
  const version = ++trendsVersion
  trendsLoading.value = !trends.value.snapshot
  trendsError.value = ''
  try {
    const response = await get<{ data: TrendState }>(trendPath)
    if (version !== trendsVersion) return
    if (response.data.snapshot?.id === trends.value.snapshot?.id) {
      trends.value = { ...response.data, snapshot: trends.value.snapshot }
    } else trends.value = response.data
    if (trends.value.job?.state === 'running' && activeTab.value === 'trends') trendsTimer = setTimeout(readTrends, 2000)
  } catch (error) {
    if (version === trendsVersion) trendsError.value = sourceLoadMessage(error, '读取需求趋势失败')
  } finally {
    if (version === trendsVersion) trendsLoading.value = false
  }
}

async function startTrends() {
  if (trendsStarting.value || trends.value.job?.state === 'running') return
  clearTimeout(trendsTimer)
  trendsLoading.value = false
  trendsStarting.value = true
  trendsError.value = ''
  const version = ++trendsVersion
  try {
    await post(`${trendPath}/refresh`)
    if (version === trendsVersion) {
      trendsStarting.value = false
      await readTrends()
    }
  } catch (error) {
    if (version === trendsVersion) trendsError.value = sourceLoadMessage(error, '启动趋势分析失败')
  } finally {
    if (version === trendsVersion) trendsStarting.value = false
  }
}

async function readResearch() {
  if (researchStarting.value) return
  clearTimeout(researchTimer)
  const version = ++researchVersion
  researchLoading.value = !research.value.snapshot
  researchError.value = ''
  try {
    const { data } = await get<{ data: ResearchState }>(researchPath)
    if (version !== researchVersion) return
    research.value = data.snapshot?.id === research.value.snapshot?.id ? { ...data, snapshot: research.value.snapshot } : data
    if (research.value.job?.state === 'running' && activeTab.value === 'research') researchTimer = setTimeout(readResearch, 2000)
  } catch (error) {
    if (version === researchVersion) researchError.value = sourceLoadMessage(error, '读取研发洞察失败')
  } finally {
    if (version === researchVersion) researchLoading.value = false
  }
}

async function startResearch() {
  if (researchStarting.value || research.value.job?.state === 'running') return
  clearTimeout(researchTimer)
  researchLoading.value = false
  researchStarting.value = true
  researchError.value = ''
  const version = ++researchVersion
  try {
    await post(`${researchPath}/refresh`)
    if (version === researchVersion) {
      researchStarting.value = false
      await readResearch()
    }
  } catch (error) {
    if (version === researchVersion) researchError.value = sourceLoadMessage(error, '启动研发分析失败')
  } finally {
    if (version === researchVersion) researchStarting.value = false
  }
}

async function loadSavedCustomerBrief() {
  const version = searchVersion
  const key = selectedCompanyKey.value
  loadingSavedBrief.value = true
  try {
    const { data } = await get<{ data: SavedCustomerBrief | null }>(`${archivePath}/brief?customer=${encodeURIComponent(key)}`)
    if (version !== searchVersion || !data) return
    savedBrief.value = data
    showBrief(data.brief, data.references, version)
  } catch (error) {
    if (version === searchVersion) briefError.value = sourceLoadMessage(error, '读取已保存的简报失败')
  } finally {
    if (version === searchVersion) loadingSavedBrief.value = false
  }
}

async function searchEvidence(kind: EvidenceKind, query: string): Promise<Evidence> {
  const kb = sources.value[kind]
  if (!kb) return { kind, items: [], message: '当前空间没有唯一且可访问的同名知识库。' }
  try {
    const response = await knowledgeSemanticSearch({ query, knowledge_base_ids: [kb] })
    if (!response.success || (response.data !== null && !Array.isArray(response.data))) {
      throw new Error('检索响应无效')
    }
    const matches: KnowledgeReferenceLike[] = response.data ?? []
    const seen = new Set<string>()
    const items = matches.filter(item => {
      if (item.knowledge_base_id !== kb || !item.knowledge_id || !item.content?.trim()) return false
      const key = `${item.knowledge_id}:${item.content.trim()}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }).slice(0, 4)
    return { kind, items, available: true, message: items.length ? '' : '本次检索未找到可展示的证据。' }
  } catch {
    return { kind, items: [], message: '检索失败，请稍后重试。' }
  }
}

function retrieveTechnicalEvidence(query: string) {
  return Promise.all([searchEvidence('meetings', query), searchEvidence('capabilities', query)])
}

async function searchReviewCapabilities(query: string): Promise<Evidence> {
  const evidence = await searchEvidence('capabilities', query)
  const kb = sources.value.capabilities
  if (!kb || !/(?:刻蚀|蚀刻|エッチング|\betch(?:ing)?\b)/i.test(query) || evidence.items.some(isEtchingWorkbook)) return evidence
  try {
    const response = await listKnowledgeFiles(kb, { page: 1, page_size: 10, keyword: etchingWorkbookName })
    const files: SourceFile[] = Array.isArray(response.data) ? response.data : []
    const matching = files.filter(file =>
      file.file_name === etchingWorkbookName && file.parse_status === 'completed' && file.enable_status === 'enabled')
    if (matching.length !== 1) return evidence
    const [file] = matching
    return { ...evidence, available: true, message: '', items: [...evidence.items, {
      knowledge_id: file.id, knowledge_base_id: kb, knowledge_filename: file.file_name,
    }] }
  } catch {
    return evidence
  }
}

function resetAnalysis() {
  searchVersion++
  briefRequest?.abort()
  briefRequest = undefined
  evidence.value = []
  brief.value = undefined
  briefReferences.value = []
  briefError.value = ''
  usesLegacyBrief.value = false
  isGenerating.value = false
  isSearching.value = false
  customerBriefStatus.value = ''
  savedBrief.value = undefined
  loadingSavedBrief.value = false
}

function showBrief(result: Brief, references: ResearchBriefReference[], version: number) {
  briefReferences.value = references
  brief.value = result
  const citedIds = new Set(Object.values(result).flatMap(section => section.source_ids))
  const documentsByLibrary = new Map<string, Set<string>>()
  for (const id of citedIds) {
    const reference = references[id - 1]
    if (!reference || !('item' in reference)) continue
    const { knowledge_id, knowledge_base_id, knowledge_filename } = reference.item
    if (!knowledge_id || knowledge_filename) continue
    const library = knowledge_base_id || ''
    if (!documentsByLibrary.has(library)) documentsByLibrary.set(library, new Set())
    documentsByLibrary.get(library)?.add(knowledge_id)
  }
  for (const [library, ids] of documentsByLibrary) {
    const params = new URLSearchParams()
    for (const id of ids) params.append('ids', id)
    void batchQueryKnowledge(params.toString(), library || undefined).then(response => {
      if (version !== searchVersion || !Array.isArray(response.data)) return
      const names = new Map<string, string>()
      for (const file of response.data) {
        if (ids.has(file?.id) && typeof file.file_name === 'string' && file.file_name.trim()) names.set(file.id, file.file_name)
      }
      briefReferences.value = briefReferences.value.map(reference => {
        if (!('item' in reference)) return reference
        const name = names.get(reference.item.knowledge_id || '')
        return name ? { item: { ...reference.item, knowledge_filename: name } } : reference
      })
    }).catch(() => { /* Keep the source title when file metadata is unavailable. */ })
  }
}

function canCheckCoverage(issue: ResearchIssue) {
  return Boolean(issue.metric && issue.material && issue.process)
}

function researchScope(issue: ResearchIssue) {
  return canCheckCoverage(issue) ? `${issue.material} · ${issue.process}` : ''
}

function researchTitle(issue: ResearchIssue) {
  return researchScope(issue) ? issue.metric : issue.title
}

function targetPreview(issue: ResearchIssue) {
  const { quantified, values } = researchTargetBreakdown(issue)
  if (!quantified) return '现有记录尚无量化目标'
  const examples = values.slice(0, 3).map(item => `${item.label}（${item.customers} 家）`).join('、')
  const more = values.length > 3 ? `等 ${values.length} 种数值要求` : ''
  return `${quantified} / ${issue.customerCount} 家提出量化目标 · ${examples}${more}`
}

function testConditionsPreview(issue: ResearchIssue) {
  const { quantified, documentedMethod } = researchTargetBreakdown(issue)
  if (!quantified) return ''
  if (!documentedMethod) return '量化记录中暂无同时注明测量方法和测试条件的要求'
  return `${documentedMethod} / ${quantified} 家给出的量化要求中有明确测量方法和测试条件`
}

function validationAction(issue: ResearchIssue) {
  if (!canCheckCoverage(issue)) return '向客户确认材料、工艺或要验证的指标'
  const result = coverage.value[issue.id]
  if (!result) {
    const { quantified, documentedMethod } = researchTargetBreakdown(issue)
    if (!quantified) return '先确认客户共用的验收指标'
    if (!documentedMethod) return '先确认测量方法和测试条件，再对照内部实测'
    return '核对内部是否已有同口径实测'
  }
  switch (result.status) {
    case 'unavailable': return '确认能力库可访问后重新核对'
    case 'missing': return '补查实验或验收记录'
    case 'conditions': return '核对样品、测试条件和测量方法'
    case 'comparable': return result.matched < result.numericTargets
      ? '补查其余客户目标的实测'
      : '复核已有实测可用于哪些客户场景'
  }
}

function coverageLabel(issue: ResearchIssue) {
  return coverage.value[issue.id]?.label || (canCheckCoverage(issue) ? '尚未检查实测' : '技术条件待补充')
}

async function checkCoverage(issues: ResearchIssue[]) {
  if (!issues.length || coverageProgress.value) return
  const version = ++coverageVersion
  coverageProgress.value = { done: 0, total: issues.length }
  for (const issue of issues) {
    const result = await searchEvidence('capabilities', `${researchQuery(issue)} 实测 测试结果 测量条件`)
    if (version !== coverageVersion) return
    recordCoverage(issue, result)
    coverageProgress.value.done++
  }
  coverageProgress.value = undefined
}

function recordCoverage(issue: ResearchIssue, result?: Evidence) {
  coverage.value[issue.id] = {
    ...checkResearchCoverage(issue, result?.available ? result.items : null),
    items: result?.items ?? [],
  }
}

function clearCoverage() {
  coverageVersion++
  coverage.value = {}
  coverageProgress.value = undefined
}

async function findResearchEvidence(issue: ResearchIssue) {
  if (isSearching.value || isGenerating.value) return
  resetAnalysis()
  const version = searchVersion
  isSearching.value = true
  const results = await retrieveTechnicalEvidence(researchQuery(issue))
  if (version !== searchVersion) return
  evidence.value = results
  const capability = results.find(group => group.kind === 'capabilities')
  if (canCheckCoverage(issue) && !coverage.value[issue.id]) {
    recordCoverage(issue, capability)
  }
  isSearching.value = false
  isGenerating.value = true
  const controller = new AbortController()
  briefRequest = controller
  const { request, references } = prepareResearchBrief(issue, results)
  try {
    const result = await generateBrief(request, controller.signal, () => { usesLegacyBrief.value = true })
    if (version !== searchVersion) return
    showBrief(result, references, version)
  } catch (error) {
    if (version !== searchVersion) return
    const message = (error as { message?: unknown })?.message
    briefError.value = typeof message === 'string' && /[\u4e00-\u9fff]/.test(message)
      ? message : '简报生成服务暂不可用。'
  } finally {
    if (version === searchVersion) {
      briefRequest = undefined
      isGenerating.value = false
    }
  }
}

async function findCustomerEvidence() {
  const customer = selectedCompany.value
  const snapshotId = archive.value.snapshot?.id
  if (!customer || !snapshotId || isGenerating.value || loadingSavedBrief.value) return
  const version = ++searchVersion
  briefError.value = ''
  const controller = new AbortController()
  briefRequest = controller
  isGenerating.value = true
  customerBriefStatus.value = '智能体正在分析客户资料并拟定检索词…'
  try {
    const prepared = prepareBrief('customer', customer.name, customer.leads, [], customer.reports)
    const result = await generateReasoningBrief(prepared, sources.value, controller.signal, () => {
      if (version === searchVersion) customerBriefStatus.value = '智能体正在检索知识库并核对技术证据…'
    })
    if (version !== searchVersion) return
    customerBriefStatus.value = '正在保存客户简报…'
    const { data } = await post<{ data: SavedCustomerBrief }>(
      `${archivePath}/brief?customer=${encodeURIComponent(customer.key)}`,
      { ...result, snapshotId, inputVersion: customer.inputVersion }, { signal: controller.signal },
    )
    if (version !== searchVersion) return
    savedBrief.value = data
    showBrief(data.brief, data.references, version)
  } catch (error) {
    if (version === searchVersion) briefError.value = sourceLoadMessage(error, '智能推理生成客户简报失败')
  } finally {
    if (version === searchVersion) {
      briefRequest = undefined
      isGenerating.value = false
      customerBriefStatus.value = ''
    }
  }
}

function openBriefSource(id: number) {
  const reference = briefReferences.value[id - 1]
  if (!reference) return
  if ('lead' in reference && savedBrief.value) void openArchivedRow(reference.lead, savedBrief.value)
  else if ('lead' in reference) openRow(reference.lead)
  else if ('report' in reference) void openArchivedRow(reference.report, savedBrief.value)
  else if ('research' in reference) void openResearchRow(reference.research)
  else openEvidence(reference.item)
}

function openActivity(activity: CustomerActivity) {
  void openArchivedRow(activity.source)
}

function openRow(lead: SemiconLead) {
  if (!workbookBlob.value) return
  chosenRow.value = { ...lead, blob: workbookBlob.value, name: workbookName, type: 'xlsx' }
  chosenReference.value = undefined
  previewVisible.value = true
}

async function openArchivedRow(row: SemiconLead | SalesReport,
  snapshot: { leadFileId: string; files: ArchiveFile[] } | undefined = archive.value.snapshot ?? undefined) {
  const id = 'documentId' in row ? row.documentId : snapshot?.leadFileId
  await openSavedRow(row, snapshot?.files.find(item => item.id === id))
}

function openTrendRow(row: TrendSource) {
  return openSavedRow(row, trends.value.snapshot?.files.find(file => file.id === row.documentId))
}

function openResearchRow(row: TrendSource) {
  return openSavedRow(row, research.value.snapshot?.files.find(file => file.id === row.documentId))
}

async function openSavedRow(row: Pick<RowPreview, 'id' | 'sheet' | 'row' | 'company'>, file: ArchiveFile | undefined) {
  const version = ++previewVersion
  previewError.value = ''
  if (!file) {
    previewError.value = '未找到该记录对应的原表。'
    return
  }
  try {
    const blob = await getDown(`${archivePath}/source/${file.digest}`)
    if (version !== previewVersion) return
    chosenRow.value = { ...row, blob, name: file.name, type: file.type }
    chosenReference.value = undefined
    previewVisible.value = true
  } catch (error) {
    if (version === previewVersion) previewError.value = sourceLoadMessage(error, '打开保存的原表失败')
  }
}

function openEtchingWorkbookRow({ blob, sheet, row, material }: EtchingWorkbookSource) {
  previewVersion++
  previewError.value = ''
  chosenReference.value = undefined
  chosenRow.value = { id: `${sheet}:${row}`, company: material, sheet, row, blob, name: etchingWorkbookName, type: 'xlsx' }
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
  reports: '营业报告引用',
  meetings: '相关专家会议',
  capabilities: '相关设备与工艺能力',
}

watch([() => auth.effectiveTenantId, () => auth.currentUserId], () => {
  resetAnalysis()
  comparisonDemand.value = ''
  previewVersion++
  previewVisible.value = false
  archive.value = { snapshot: null, job: null }
  trendsVersion++
  clearTimeout(trendsTimer)
  trends.value = { snapshot: null, job: null }
  trendsLoading.value = false
  trendsStarting.value = false
  trendsError.value = ''
  researchVersion++
  clearTimeout(researchTimer)
  research.value = { snapshot: null, job: null }
  researchLoading.value = false
  researchStarting.value = false
  researchError.value = ''
  sources.value = {}
  leads.value = []
  workbookBlob.value = undefined
  void reload()
  if (isManualReview.value) {
    archiveVersion++
    clearTimeout(archiveTimer)
  } else {
    void readArchive()
  }
  clearCoverage()
  researchProduct.value = ''
  if (activeTab.value === 'trends') void readTrends()
  if (activeTab.value === 'research') void readResearch()
  if (activeTab.value === 'customers' && selectedCompanyKey.value && customerTab.value === 'brief') void loadSavedCustomerBrief()
}, { immediate: true })
watch(isManualReview, manual => {
  if (manual) {
    archiveVersion++
    clearTimeout(archiveTimer)
  } else {
    void reload()
    void readArchive()
  }
})
watch(activeTab, tab => {
  if (tab === 'trends') void readTrends()
  else clearTimeout(trendsTimer)
  if (tab === 'research') void readResearch()
  else clearTimeout(researchTimer)
})
watch(() => research.value.snapshot?.id, clearCoverage)
watch(researchProducts, products => {
  if (researchProduct.value && !products.includes(researchProduct.value)) researchProduct.value = ''
})
watch(researchProduct, () => { researchLimit.value = 20; sharedSignalLimit.value = 6 })
watch([activeTab, selectedCompanyKey, researchTopic, customerTab], () => {
  resetAnalysis()
  previewVersion++
  previewError.value = ''
  previewVisible.value = false
  if (activeTab.value === 'customers' && selectedCompanyKey.value && customerTab.value === 'brief') void loadSavedCustomerBrief()
})
onBeforeUnmount(() => {
  clearCoverage()
  resetAnalysis()
  archiveVersion++
  trendsVersion++
  researchVersion++
  clearTimeout(researchTimer)
  previewVersion++
  clearTimeout(archiveTimer)
  clearTimeout(trendsTimer)
})
</script>

<template>
  <main class="ucip-page">
    <div class="ucip-workspace">
      <CustomerInsightsHeader :active="activeTab" />

      <nav v-if="isReviewPage" class="review-subnav" aria-label="技术初审功能">
        <RouterLink :to="{ name: 'customerInsightTechnicalReview', query: { ...route.query, review: undefined } }"
          v-slot="{ href, navigate }" custom>
          <a :href="href" :aria-current="!isProcessComparison ? 'page' : undefined" @click="navigate">需求初审</a>
        </RouterLink>
        <RouterLink :to="{ name: 'customerInsightTechnicalReview', query: { ...route.query, review: 'process' } }"
          v-slot="{ href, navigate }" custom>
          <a :href="href" :aria-current="isProcessComparison ? 'page' : undefined" @click="navigate">工艺对照</a>
        </RouterLink>
      </nav>
      <ProcessComparison v-if="isProcessComparison" :key="`process:${auth.effectiveTenantId}:${auth.currentUserId}:${selectedCompanyKey}`"
        :initial-demand="comparisonDemand" />
      <template v-else-if="isManualReview">
        <p v-if="previewError" role="alert">{{ previewError }}</p>
        <CustomerTechnicalReview :key="`manual:${auth.effectiveTenantId}:${auth.currentUserId}`"
          :search-capabilities="searchReviewCapabilities" :sources-loading="isLoading"
          @customer-source="openArchivedRow" @capability-source="openEvidence" @workbook-source="openEtchingWorkbookRow" @process-comparison="openProcessComparison" />
      </template>

      <template v-else-if="activeTab === 'trends'">
        <p v-if="previewError" role="alert">{{ previewError }}</p>
        <DemandTrendsPanel :state="trends" :loading="trendsLoading" :starting="trendsStarting" :error="trendsError"
          :lead-count="leadCustomerCount" @start="startTrends" @source="openTrendRow" />
      </template>
      <template v-else-if="activeTab === 'research'">
        <p v-if="previewError" role="alert">{{ previewError }}</p>
        <p v-if="researchError" role="alert">{{ researchError }}</p>
        <p v-if="research.job?.state === 'failed'" role="alert">{{ research.job.error }}</p>
        <p v-if="research.snapshot && research.job?.state === 'running'" class="muted" role="status">
          正在更新研发分析 · {{ research.job.done }} / {{ research.job.total }}
        </p>
        <section v-if="!research.snapshot" class="ucip-cover research-cover">
          <div>
            <h2>多客户共性发现</h2>
            <p v-if="researchLoading" role="status">正在读取研发分析…</p>
            <p v-else-if="research.job?.state === 'running'" role="status">
              {{ research.job.total ? `智能体已分析记录 · ${research.job.done} / ${research.job.total}` : '正在读取源资料…' }}
            </p>
            <template v-else>
              <p>智能体将分析展会线索和营业报告，找出多家客户重复提出的技术要求。</p>
              <t-button class="ucip-cover-action" :loading="researchStarting" @click="startResearch">启动研发分析</t-button>
            </template>
          </div>
        </section>
        <div v-else-if="!researchTopic" class="research-page">
          <section class="ucip-cover research-cover" aria-labelledby="research-title">
            <div>
              <h2 id="research-title">多客户共性发现</h2>
              <p>分析发布于 {{ new Date(research.snapshot.publishedAt).toLocaleString('zh-CN') }}</p>
              <t-button class="ucip-cover-action" :disabled="research.job?.state === 'running'" :loading="researchStarting" @click="startResearch">重新分析原表</t-button>
            </div>
            <dl class="ucip-cover-stats">
              <div><dt>跨场景关注点</dt><dd>{{ sharedSignals.length }}</dd></div>
              <div><dt>同场景主题</dt><dd>{{ filteredIssues.length }}</dd></div>
              <div><dt>涉及客户</dt><dd>{{ sharedCustomers }}</dd></div>
            </dl>
          </section>
          <section v-if="researchProducts.length || checkableIssues.length || coverageProgress" class="ucip-panel card research-filter">
            <div class="research-controls">
              <label v-if="researchProducts.length">产品
                <select v-model="researchProduct">
                  <option value="">全部产品</option>
                  <option v-for="product in researchProducts" :key="product" :value="product">{{ product }}</option>
                </select>
              </label>
              <t-button v-if="checkableIssues.length" variant="outline" :disabled="isLoading" :loading="!!coverageProgress"
                @click="checkCoverage(checkableIssues)">检查当前列表的实测</t-button>
            </div>
            <p v-if="coverageProgress" role="status">正在检索能力库 · {{ coverageProgress.done }} / {{ coverageProgress.total }}</p>
          </section>
          <p v-if="!filteredIssues.length && !sharedSignals.length" class="ucip-panel card muted">当前范围内，尚未发现两家及以上客户共同提出的技术主题。</p>
          <section v-if="sharedSignals.length" class="ucip-panel card">
            <h2>跨场景反复出现的指标</h2>
            <p class="muted">这些指标出现在不同材料和工艺场景，各场景的数值与测试条件可展开查看。</p>
            <details v-for="signal in sharedSignals.slice(0, sharedSignalLimit)" :key="signal.metric" class="record research-demand">
              <summary>
                <strong>{{ signal.metric }}</strong>
                <span class="muted">{{ signal.customerCount }} 家客户 · {{ signal.contexts.length }} 种材料与工艺组合</span>
              </summary>
              <ul>
                <li v-for="context in signal.contexts" :key="context.label" class="research-observation">
                  <strong>{{ context.label }}</strong>
                  <span class="muted"> · {{ context.citations.length }} 家</span>
                  <ul>
                    <li v-for="citation in context.citations" :key="`${citation.customer}:${citation.source.id}`">
                      <button class="link" type="button" @click="openResearchRow(citation.source)">
                        {{ citation.customer }} · {{ citation.source.kind === 'lead' ? '展会线索' : '营业报告' }}第 {{ citation.source.row }} 行
                      </button>
                      <ul v-if="citation.targets.length">
                        <li v-for="(target, index) in citation.targets" :key="index">
                          {{ target.expression }}<span v-if="target.method"> · {{ target.method }}</span><span v-if="target.conditions"> · {{ target.conditions }}</span>
                        </li>
                      </ul>
                    </li>
                  </ul>
                </li>
              </ul>
            </details>
            <t-button v-if="sharedSignalLimit < sharedSignals.length" variant="text" @click="sharedSignalLimit += 6">显示更多关注点</t-button>
          </section>
          <section v-if="filteredIssues.length" class="research-group">
            <h2>同一场景的共同要求</h2>
            <div class="research-grid">
              <article v-for="issue in visibleIssues" :key="issue.id" class="ucip-panel card research-card">
                <div>
                  <p v-if="researchScope(issue)" class="research-scope">{{ researchScope(issue) }}</p>
                  <h3><button class="theme-link" type="button" @click="openTopic(issue.id)">{{ researchTitle(issue) }} <span aria-hidden="true">→</span></button></h3>
                  <p class="customer-signal"><strong>{{ issue.customerCount }} 家客户</strong><span class="muted"> · {{ issue.demands.length }} 项相关需求</span></p>
                </div>
                <dl class="research-facts">
                  <div><dt>目标分布</dt><dd>{{ targetPreview(issue) }}</dd></div>
                  <div v-if="testConditionsPreview(issue)"><dt>测试口径</dt><dd>{{ testConditionsPreview(issue) }}</dd></div>
                  <div>
                    <dt>内部实测</dt>
                    <dd>
                      {{ coverageLabel(issue) }}
                      <span v-if="coverage[issue.id]?.status === 'comparable'">
                        · {{ coverage[issue.id].matched }} / {{ coverage[issue.id].numericTargets }} 条数值要求找到达标实测
                      </span>
                    </dd>
                  </div>
                </dl>
                <p class="theme-action"><strong>下一步</strong> {{ validationAction(issue) }}</p>
              </article>
            </div>
          </section>
          <t-button v-if="researchLimit < filteredIssues.length" variant="outline" @click="researchLimit += 20">
            显示更多主题（已显示 {{ visibleIssues.length }} / {{ filteredIssues.length }}）
          </t-button>
        </div>
        <div v-else class="research-page">
          <section class="ucip-panel card research-intro">
            <button class="link research-back" type="button" @click="openTopic()">← 返回共性发现</button>
            <div class="research-heading">
              <div>
                <p v-if="researchScope(researchTopic)" class="research-scope">{{ researchScope(researchTopic) }}</p>
                <h2>{{ researchTitle(researchTopic) }}</h2>
                <p class="muted">
                  {{ researchTopic.customerCount }} 家客户 · {{ researchTopic.demands.length }} 项相关需求<span v-if="researchTopic.latestDate"> · 最近记录 {{ researchTopic.latestDate }}</span>
                </p>
              </div>
              <t-button v-if="canCheckCoverage(researchTopic)" variant="outline" :disabled="isLoading" :loading="!!coverageProgress"
                @click="checkCoverage([researchTopic])">{{ selectedCoverage ? '重新检查实测' : '检查内部实测' }}</t-button>
            </div>
            <dl class="research-facts theme-overview">
              <div><dt>目标分布</dt><dd>{{ targetPreview(researchTopic) }}</dd></div>
              <div v-if="testConditionsPreview(researchTopic)"><dt>测试口径</dt><dd>{{ testConditionsPreview(researchTopic) }}</dd></div>
              <div>
                <dt>内部实测</dt>
                <dd>
                  {{ coverageLabel(researchTopic) }}
                  <span v-if="selectedCoverage && selectedCoverage.comparable">
                    · {{ selectedCoverage.comparable }} 条要求有可比结果，{{ selectedCoverage.matched }} 条有达标记录
                  </span>
                </dd>
              </div>
            </dl>
            <p v-if="coverageProgress" role="status">正在检索能力库 · {{ coverageProgress.done }} / {{ coverageProgress.total }}</p>
            <p class="theme-action"><strong>下一步</strong> {{ validationAction(researchTopic) }}</p>
          </section>
          <div class="detail">
            <section class="ucip-panel card">
              <h2>客户要求与原文</h2>
              <details v-for="demand in researchTopic.demands" :key="demand.id" class="record research-demand">
                <summary>
                  <strong>{{ demand.customer }}</strong>
                  <span class="muted">{{ demand.targets.map(target => target.expression).join(' / ') || demand.title }}</span>
                </summary>
                <p v-if="demand.targets.length">{{ demand.title }}</p>
                <ul v-if="demand.targets.some(target => target.method || target.conditions)">
                  <li v-for="(target, index) in demand.targets.filter(item => item.method || item.conditions)" :key="index">
                    {{ target.expression }}<span v-if="target.method"> · {{ target.method }}</span><span v-if="target.conditions"> · {{ target.conditions }}</span>
                  </li>
                </ul>
                <ul v-if="demand.conditions.length">
                  <li v-for="condition in demand.conditions" :key="condition">{{ condition }}</li>
                </ul>
                <p v-if="demand.question" class="muted">待确认 · {{ demand.question }}</p>
                <div v-for="item in demand.observations" :key="item.id" class="research-observation">
                  <button class="link" type="button" @click="openResearchRow(item.source)">
                    {{ item.source.kind === 'lead' ? '展会线索' : '营业报告' }} · {{ item.source.sheet }} 第 {{ item.source.row }} 行
                  </button>
                  <span v-if="item.source.date" class="muted"> · {{ item.source.date }}</span>
                  <p class="excerpt">{{ item.quote }}</p>
                  <p v-if="item.progress" class="muted">已记录进展 · {{ item.progress }}</p>
                </div>
              </details>
            </section>
            <section class="ucip-panel card">
              <h2>技术依据与研发简报</h2>
              <p v-if="loadError" role="alert">{{ loadError }}</p>
              <p v-else-if="!brief && !isSearching && !isGenerating" class="muted">结合客户原文、专家会议和工艺能力资料，整理技术依据与验证建议。</p>
              <t-button theme="primary" :disabled="isLoading" :loading="isSearching || isGenerating"
                @click="findResearchEvidence(researchTopic)">检索并生成研发简报</t-button>
              <CustomerBrief :brief="brief" :citations="briefCitations" :loading="isGenerating" :error="briefError" :legacy="usesLegacyBrief" research @source="openBriefSource" />
              <details v-if="coverage[researchTopic.id]?.items.length" class="evidence">
                <summary>查看能力库核对片段</summary>
                <article v-for="(item, index) in coverage[researchTopic.id].items" :key="item.id || index" class="record">
                  <button class="link" type="button" @click="openEvidence(item)">{{ item.knowledge_title || item.knowledge_filename || '查看来源' }}</button>
                  <p class="excerpt">{{ item.content }}</p>
                </article>
              </details>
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
        </div>
        <details v-for="group in researchReviewGroups" :key="group.label" class="ucip-panel card">
          <summary>{{ group.rows.length }} 条{{ group.label }}</summary>
          <ul>
            <li v-for="row in group.rows" :key="row.id" class="research-observation">
              <button class="link" type="button" @click="openResearchRow(row)">
                {{ row.kind === 'lead' ? '展会线索' : '营业报告' }} · {{ row.sheet }} 第 {{ row.row }} 行
              </button>
              <ul v-if="row.reasons?.length">
                <li v-for="reason in row.reasons" :key="reason">{{ reason }}</li>
              </ul>
              <span v-else class="muted"> · 此批次未保存具体原因。</span>
            </li>
          </ul>
        </details>
      </template>
      <template v-else>
        <p v-if="archiveError" class="archive-alert" role="alert">{{ archiveError }}</p>
        <p v-if="previewError" class="archive-alert" role="alert">{{ previewError }}</p>
        <div v-if="selectedCompany && customerProfile" class="customer-profile">
          <RouterLink class="archive-back" :to="{ name: 'customerInsights', query: { source: route.query.source } }">
            <t-icon name="arrow-left" aria-hidden="true" /> 返回客户列表
          </RouterLink>
          <section class="ucip-panel profile-overview" aria-labelledby="profile-name">
            <header class="ucip-cover profile-cover">
              <div class="profile-identity">
                <span class="company-mark" aria-hidden="true">{{ customerProfile.name.slice(0, 1).toUpperCase() }}</span>
                <div>
                  <h2 id="profile-name">{{ customerProfile.name }}</h2>
                  <p v-if="customerProfile.latestDatedActivity">
                    <t-icon name="time" aria-hidden="true" /> 最近{{ customerProfile.latestDatedActivity.dateLabel }} ·
                    {{ customerProfile.latestDatedActivity.date }}
                  </p>
                </div>
              </div>
              <dl class="ucip-cover-stats">
                <div><dt>独立需求</dt><dd>{{ selectedCompany.demands.length }}</dd></div>
                <div><dt>展会线索</dt><dd>{{ selectedCompany.leads.length }}</dd></div>
                <div><dt>营业报告</dt><dd>{{ selectedCompany.reports.length }}</dd></div>
              </dl>
            </header>
            <CustomerOverviewFields v-if="archive.snapshot" :customer-key="selectedCompany.key"
              :snapshot-id="archive.snapshot.id" :activities="customerProfile.activities" :raw-products="customerProfile.products" @source="openActivity" />
            <dl class="profile-fields">
              <div>
                <dt>关联最终客户</dt>
                <dd>{{ customerProfile.endCustomers.join('、') || '暂无其他最终客户记录' }}</dd>
              </div>
            </dl>
          </section>
          <nav class="tabs profile-navigation" aria-label="客户档案内容">
            <button type="button" :aria-current="customerTab === 'profile' ? 'page' : undefined" @click="showCustomerTab('profile')">需求与活动</button>
            <button type="button" :aria-current="customerTab === 'brief' ? 'page' : undefined" @click="showCustomerTab('brief')">客户简报</button>
            <button type="button" :aria-current="customerTab === 'review' ? 'page' : undefined" @click="showCustomerTab('review')">技术初审</button>
          </nav>
          <div v-if="customerTab === 'profile'" class="profile-content">
            <section class="ucip-panel card">
              <CustomerDemandTable
                :key="selectedCompany.key"
                :demands="selectedCompany.demands"
                :leads="selectedCompany.leads"
                :reports="selectedCompany.reports"
                @source="openArchivedRow"
                @report="openArchivedRow"
              />
            </section>
            <section class="ucip-panel card">
              <header class="timeline-heading">
                <h2>活动时间线</h2>
                <span>{{ customerProfile.activities.length }} 条记录</span>
              </header>
              <p v-if="!customerProfile.activities.length" class="muted">暂无活动记录。</p>
              <ol v-else class="activity-timeline">
                <li v-for="activity in customerProfile.activities" :key="activity.id" class="activity-entry">
                  <div class="activity-meta">
                    <span class="activity-origin" :class="{ 'report-origin': activity.kind === 'report' }">{{ activity.kind === 'lead' ? 'SEMICON 线索' : 'UCH 营业报告' }}</span>
                    <span>{{ activity.date ? `${activity.dateLabel} ${activity.date}` : '未填写日期' }}</span>
                  </div>
                  <h3>{{ activity.title }}</h3>
                  <p v-if="activity.summary" class="excerpt">{{ activity.summary }}</p>
                  <ul v-if="activity.products.length" class="product-chips activity-products">
                    <li v-for="(product, index) in activity.products" :key="index">{{ product }}</li>
                  </ul>
                  <p v-if="activity.kind === 'report' && activity.source.application">用途 · {{ activity.source.application }}</p>
                  <p v-if="activity.endCustomer" class="muted">最终客户 · {{ activity.endCustomer }}</p>
                  <p v-if="activity.kind === 'report' && activity.source.purpose" class="excerpt">目的与背景 · {{ activity.source.purpose }}</p>
                  <p v-if="activity.kind === 'report' && activity.source.issues" class="excerpt">报告课题 · {{ activity.source.issues }}</p>
                  <details v-if="activity.details || activity.outcome" class="report-details">
                    <summary>查看原文摘录</summary>
                    <p v-if="activity.outcome" class="excerpt">报告结论 · {{ activity.outcome }}</p>
                    <p v-if="activity.details && activity.details !== activity.outcome" class="excerpt">{{ activity.details }}</p>
                  </details>
                  <p v-if="activity.nextAction" class="excerpt next-action"><strong>计划下一步</strong> {{ activity.nextAction }}</p>
                  <button class="link archive-source" type="button" @click="openActivity(activity)">
                    <t-icon name="file" aria-hidden="true" /> 查看原表 · 第 {{ activity.source.row }} 行
                  </button>
                </li>
              </ol>
            </section>
          </div>
          <CustomerTechnicalReview v-else-if="customerTab === 'review'"
            :key="`${auth.effectiveTenantId}:${auth.currentUserId}:${archive.snapshot?.id}:${selectedCompany.key}:${selectedCompany.inputVersion}`"
            :company="selectedCompany" :snapshot-id="archive.snapshot?.id" :search-capabilities="searchReviewCapabilities"
            :sources-loading="isLoading" @customer-source="openArchivedRow" @capability-source="openEvidence" @workbook-source="openEtchingWorkbookRow" @process-comparison="openProcessComparison" />
          <section v-else class="ucip-panel card">
            <h2>跟进与技术证据</h2>
            <p v-if="!brief" class="muted">智能体从客户资料提炼检索词，查找会议和设备工艺证据，生成带引用的简报。</p>
            <p v-if="savedBrief" class="muted">保存于 {{ new Date(savedBrief.savedAt).toLocaleString('zh-CN') }}<span v-if="savedBrief.inputVersion !== selectedCompany.inputVersion"> · 客户资料已更新，当前显示上一版简报</span></p>
            <CustomerBrief :brief="brief" :citations="briefCitations" :loading="isGenerating || loadingSavedBrief" :status="loadingSavedBrief ? '正在读取已保存的简报…' : customerBriefStatus" :error="briefError" @source="openBriefSource" />
            <div class="brief-actions">
              <t-button theme="primary" :loading="isGenerating" :disabled="loadingSavedBrief" @click="findCustomerEvidence">
                {{ savedBrief ? '重新生成客户简报' : '检索并生成客户简报' }}
              </t-button>
            </div>
          </section>
        </div>
        <div v-else class="archive-directory">
          <section class="ucip-cover directory-cover" aria-labelledby="archive-title">
            <div class="directory-intro">
              <h2 id="archive-title">客户档案</h2>
              <p v-if="archive.snapshot">最近发布于 {{ new Date(archive.snapshot.publishedAt).toLocaleString('zh-CN') }}</p>
              <p v-else>汇总客户需求、营业报告与跟进记录。</p>
              <t-button class="ucip-cover-action" :loading="archiveStarting" :disabled="archive.job?.state === 'running'"
                @click="startArchive">整理客户档案</t-button>
            </div>
            <dl class="ucip-cover-stats">
              <div><dt>全部客户</dt><dd>{{ archive.snapshot ? companies.length : '—' }}</dd></div>
              <div><dt>有报告的客户</dt><dd>{{ archive.snapshot ? reportCompanyCount : '—' }}</dd></div>
              <div><dt>营业报告</dt><dd>{{ archive.snapshot ? reportRecordCount : '—' }}</dd></div>
            </dl>
          </section>
          <p v-if="archive.job?.state === 'running'" role="status" class="archive-status">
            {{ archive.job.total ? `正在后台整理 · 已完成 ${archive.job.done} / ${archive.job.total} 家` : '正在后台读取源资料…' }}
          </p>
          <p v-else-if="archive.job?.state === 'failed'" class="archive-alert" role="alert">{{ archive.job.error }}</p>
          <section class="ucip-panel directory-panel" aria-labelledby="directory-title">
            <header class="directory-toolbar">
              <div class="directory-title"><h2 id="directory-title">客户列表</h2><span v-if="archive.snapshot">{{ filteredCompanies.length }} 家</span></div>
              <label class="directory-search">
                <t-icon name="search" aria-hidden="true" />
                <input v-model="search" type="search" aria-label="搜索客户" placeholder="搜索公司、产品或机型" />
              </label>
            </header>
            <div class="directory-filters" role="group" aria-label="筛选客户">
              <button type="button" :aria-pressed="directoryView === 'all'" @click="showDirectory('all')">全部客户</button>
              <button type="button" :aria-pressed="directoryView === 'reports'" @click="showDirectory('reports')">有营业报告</button>
              <button type="button" class="directory-review-filter" :aria-pressed="directoryView === 'review'" @click="showDirectory('review')">
                <t-icon name="check-circle" aria-hidden="true" /> 可初审客户
                <span v-if="archive.snapshot" class="directory-filter-count">{{ reviewCompanyCount }}</span>
              </button>
              <select v-if="followUpOptions.length" v-model="followUpFilter" aria-label="按跟进状态筛选">
                <option value="">全部跟进状态</option>
                <option v-for="status in followUpOptions" :key="status" :value="status">{{ status }}</option>
              </select>
            </div>
            <p v-if="selectedCompanyKey && archive.snapshot" class="directory-notice">已发布档案中未找到该客户。</p>
            <p v-if="!archive.snapshot" class="directory-notice" role="status">
              {{ archiveLoading ? '正在读取已发布档案…' : '暂无已发布档案。整理完成后，客户会显示在这里。' }}
            </p>
            <p v-else-if="!filteredCompanies.length" class="directory-notice" role="status">
              {{ directoryView === 'review' ? '没有符合当前筛选条件的可初审客户。' : '没有匹配的客户。' }}
            </p>
            <template v-else>
              <div class="directory-columns" aria-hidden="true">
                <span>公司名称</span><span>客户行业划分</span><span>跟进状态</span><span>技术初审</span><span>最近进展</span><span></span>
              </div>
              <ul class="customer-list">
                <li v-for="{ company, progress, followUp, reviewCount } in directoryRows" :key="company.key">
                  <RouterLink class="customer-row" :to="{ name: 'customerInsights', query: { customer: company.key, source: route.query.source } }">
                    <span class="customer-name">
                      <span class="company-mark" aria-hidden="true">{{ company.name.slice(0, 1).toUpperCase() }}</span>
                      <span class="directory-identity">
                        <strong>{{ company.name }}</strong>
                        <span class="customer-records">线索 {{ company.leads.length }} · 报告 {{ company.reports.length }}</span>
                      </span>
                    </span>
                    <span class="directory-direction">
                      <span class="directory-cell-label">客户行业划分</span>
                      <span>{{ company.directoryOverview?.customerIndustryType || (company.directoryOverview?.customerIndustryType === '' ? '待确认' : '待分析') }}</span>
                    </span>
                    <span class="directory-follow-up">
                      <span class="directory-cell-label">跟进状态</span>
                      <span class="directory-status-chip" :class="{ 'is-neutral': followUp === '待确认' || followUp === '待分析' }">{{ followUp }}</span>
                    </span>
                    <span class="directory-review">
                      <span class="directory-cell-label">技术初审</span>
                      <span v-if="reviewCount" class="directory-review-chip is-ready">
                        <t-icon name="check-circle-filled" aria-hidden="true" />
                        可初审 <span class="directory-review-count">{{ reviewCount }} 条</span>
                      </span>
                      <span v-else-if="company.demands.length" class="directory-review-chip is-pending">
                        <t-icon name="time" aria-hidden="true" /> 待补充
                      </span>
                      <span v-else class="directory-review-chip is-empty">暂无需求</span>
                    </span>
                    <span class="directory-progress" :title="progress.text || undefined">
                      <span class="directory-cell-label">最近进展</span>
                      <span v-if="progress.date" class="directory-date">{{ progress.date }}</span>
                      <span class="directory-progress-text">{{ progress.text || '暂无记录' }}</span>
                    </span>
                    <t-icon class="row-arrow" name="chevron-right" aria-hidden="true" />
                  </RouterLink>
                </li>
              </ul>
            </template>
          </section>
        </div>
      </template>

    </div>

    <t-dialog v-model:visible="previewVisible" :header="chosenRow ? `${chosenRow.name} · ${chosenRow.sheet} · 第 ${chosenRow.row} 行` : '资料来源'"
      width="min(960px, 92vw)" :footer="false" destroy-on-close
      @opened="previewOpened = true" @before-close="previewOpened = false">
      <div v-if="previewVisible" class="preview">
        <DocumentPreview v-if="chosenRow" :key="chosenRow.id" :source-blob="chosenRow.blob"
          :file-type="chosenRow.type" :file-name="chosenRow.name" active source-mode fill-height :locate="rowLocate" />
        <ChatReferenceSourceView v-else-if="chosenReference" :target="chosenReference" active />
      </div>
    </t-dialog>
  </main>
</template>

<style scoped>
.review-subnav { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.review-subnav a { padding: 7px 12px; border-radius: 7px; color: var(--muted); font-weight: 650; text-decoration: none; }
.review-subnav a[aria-current="page"], .review-subnav a:hover { color: var(--teal); background: var(--ucip-tint); }
.record-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.muted { color: var(--muted); }
.tabs, .topic-list { display: flex; gap: 8px; flex-wrap: wrap; margin: 22px 0; }
.tabs button, .topic-list button {
  color: var(--ink);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 9px 14px;
  cursor: pointer;
}
.tabs button[aria-current], .topic-list button[aria-pressed="true"] { border-color: var(--teal); color: var(--teal); }
.card { padding: clamp(14px, 2vw, 24px); }
.card h2 { margin: 0 0 8px; font-size: 21px; }
.card h3 { margin: 0 0 8px; font-size: 16px; }
.brief-actions { margin-top: 16px; }
.detail { display: grid; gap: 14px; align-items: start; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.research-page { display: grid; gap: 16px; }
.research-cover .ucip-cover-action { margin-top: 16px; }
.research-cover > div:only-child { grid-column: 1 / -1; }
.research-filter .research-controls { justify-content: flex-start; }
.research-intro { border-top: 3px solid var(--teal); }
.research-heading, .research-controls { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.research-heading p { margin: 4px 0 0; }
.research-controls select { margin-left: 4px; padding: 6px; border: 1px solid var(--border); border-radius: var(--app-radius-sm); background: var(--surface); color: var(--ink); }
.research-group h2 { margin: 0 0 10px; font-size: var(--app-text-3xl); }
.research-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); gap: 12px; }
.research-card { display: grid; grid-template-rows: auto 1fr auto; gap: 12px; overflow-wrap: anywhere; }
.research-scope { margin: 0 0 4px; color: var(--teal); font-weight: 600; font-size: var(--app-text-md); }
.research-card h3 { margin: 0; font-size: var(--app-text-3xl); }
.theme-link { border: 0; padding: 0; background: transparent; color: var(--ink); text-align: left; font: inherit; font-weight: 650; cursor: pointer; }
.theme-link span { color: var(--teal); font-size: var(--app-text-lg); }
.theme-link:hover, .theme-link:focus-visible { color: var(--teal); text-decoration: underline; }
.customer-signal { margin: 8px 0 0; }
.research-facts { display: grid; align-content: start; gap: 8px; margin: 0; }
.research-facts div { display: grid; grid-template-columns: 4em minmax(0, 1fr); align-items: baseline; gap: 8px; }
.research-facts dt { color: var(--muted); font-size: var(--app-text-sm); }
.research-facts dd { margin: 0; overflow-wrap: anywhere; }
.theme-overview { margin-top: 18px; }
.theme-action { margin: 0; padding-top: 10px; border-top: 1px solid var(--border); font-size: var(--app-text-md); overflow-wrap: anywhere; }
.theme-action strong { margin-right: 6px; color: var(--teal); }
.research-intro .theme-action { margin-top: 14px; }
.research-back { margin-bottom: 12px; }
.research-demand summary { cursor: pointer; }
.research-demand summary span { margin-left: 8px; }
.research-observation { margin-top: 12px; }
@media (min-width: 980px) {
  .research-card:only-child {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr) minmax(0, .8fr);
    grid-template-rows: auto;
    gap: 24px;
    align-items: start;
  }
  .research-card:only-child .theme-action { padding: 0 0 0 16px; border-top: 0; border-left: 1px solid var(--border); }
}
.record { padding: 12px 0; border-top: 1px solid var(--border); overflow-wrap: anywhere; }
.record p { margin: 6px 0 0; }
.record-header strong { min-width: 0; overflow-wrap: anywhere; }
.record-header span { font-variant-numeric: tabular-nums; }
.link { color: var(--teal); }
.link { border: 0; background: transparent; padding: 0; text-align: left; cursor: pointer; }
.link:hover { text-decoration: underline; }
.excerpt { white-space: pre-wrap; }
.evidence { margin-top: 20px; }
.evidence .excerpt { max-height: 9rem; overflow: auto; }
.preview { height: min(65vh, 680px); min-height: 240px; overflow: auto; }
@media (max-width: 950px) {
  .detail { grid-template-columns: 1fr; }
}
</style>

<style scoped src="./customerArchiveView.css"></style>
