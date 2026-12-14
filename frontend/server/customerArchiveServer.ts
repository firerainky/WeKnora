import { attachReportFollowUps, resolveTrendReview } from './trendResolution'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { archivePath, sourceNames, workbookName, type ArchiveFile, type ArchiveJob, type ArchiveSnapshot, type ArchivedCompany, type CustomerOverview, type SavedCustomerBrief } from '../src/views/customer-insights/customerArchive'
import { normalizeCompany, readSemiconLeads } from '../src/views/customer-insights/semiconLeads'
import { buildInsightCompanies, readSalesReports, type InsightCompany } from '../src/views/customer-insights/salesReports'
import { digest, prepareCompany, publishCompany, validateProfile } from './customerArchiveModel'
import { analyzeResearch } from './customerResearchModel'
import type { ResearchReviewSource, ResearchSnapshot } from '../src/views/customer-insights/researchIssues'
import { analyzeTrends, recoverTrendRecords, trendSourceCounts, trendWorkbookRecords, type TrendRecord } from './customerTrendModel'
import { requestTrendResponse, TrendModelResponseError } from './customerTrendResponse'
import type { TrendSnapshot, TrendSource } from '../src/views/customer-insights/demandTrends'
import { analyzeResearchDashboard } from './customerResearchDashboard'
import { prepareCustomerOverview, readOverviewOptions, summarizeCustomerOverview } from './customerOverviewModel'
import type { ResearchDashboardEvidence, ResearchDashboardJob, ResearchDashboardSnapshot, ResearchDashboardTopic } from '../src/views/customer-insights/researchDashboard'
import type { ReviewHistoryInput, ReviewHistoryOutcome } from '../src/views/customer-insights/technicalReviewHistory'
import type { SavedProcessComparison } from '../src/views/customer-insights/processComparisonHistory'
import { compareEtchingDemand, etchingEvidenceFilename, readEtchingCaseDocument, type ProcessComparisonResult, type ProcessKind } from '../src/views/customer-insights/processComparison'
import { compareDepositionDemand, depositionMaterials, type DepositionCase } from '../src/views/customer-insights/depositionComparison'
import { depositionJournalLibrary, depositionReports, readTiNDepositionSamples, tinReport } from './depositionEvidence'
import { type ReviewHistoricalEntry, type ReviewHistoricalMeasurements } from '../src/views/customer-insights/reviewHistoricalMeasurements'
import { parseProcessDemandExtraction, processExtractionQuery, ruleProcessDemandPlan, type ProcessDemandPlan } from './processDemandExtraction'
import { findEtchingFollowUp, type EtchingSourceChunk } from './etchingFollowUp'
import { etchingWorkbookName } from '../src/views/customer-insights/etchingWorkbookReview'
import type { KnowledgeReferenceLike } from '../src/utils/referenceSources'

import { screenDemand, screeningAgent, screeningPrompt } from './reviewScreening'
import { reviewAgentName, reviewPrompt, reviewContract, reviewInstructions, parseAgentReview, splitSearchHit } from './technicalReviewAgent'
import type { AgentResult } from '../src/views/customer-insights/agentReview'

const { Pool } = pg
if (!process.env.CUSTOMER_ARCHIVE_DATABASE_URL) throw new Error('CUSTOMER_ARCHIVE_DATABASE_URL is required')
const pool = new Pool({
  connectionString: process.env.CUSTOMER_ARCHIVE_DATABASE_URL,
  connectionTimeoutMillis: 5000,
})
const backend = new URL(process.env.CUSTOMER_ARCHIVE_WEKNORA_URL || 'http://127.0.0.1:8080')
const port = Number(process.env.CUSTOMER_ARCHIVE_PORT || 5176)
const agentName = '批量整理客户档案'
type Headers = Record<string, string>
type Library = { id: string; name: string }
type KnowledgeFile = { id: string; file_name: string; parse_status: string; enable_status: string; file_hash?: string; updated_at?: string; file_size?: number }
type Principal = { scope: string; headers: Headers; libraries: Library[] }
type ReviewWorkbookSource = { digest: string; libraryId: string; knowledgeId: string }
type JobKind = 'archive' | 'trends' | 'research' | 'research-v2'
const publicationKey = (scope: string, kind: JobKind) => kind === 'archive' ? scope : digest(`${kind}:${scope}`)
const researchV2Scope = (principal: Principal) => digest(JSON.stringify([principal.scope,
  ...principal.libraries.filter(library => Object.values(sourceNames).some(name => library.name === name))
    .map(library => [library.name, library.id]).sort(),
]))
const jobKey = (principal: Principal, kind: JobKind) =>
  publicationKey(kind === 'research-v2' ? researchV2Scope(principal) : principal.scope, kind)

class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

await pool.query(`
CREATE TABLE IF NOT EXISTS customer_archive_publications (
  scope text PRIMARY KEY, snapshot jsonb, job jsonb
);
CREATE TABLE IF NOT EXISTS customer_archive_generated_profiles (
  scope text NOT NULL, input_version text NOT NULL, profile jsonb NOT NULL,
  PRIMARY KEY (scope, input_version)
);
CREATE TABLE IF NOT EXISTS customer_archive_workbooks (
  scope text NOT NULL, digest text NOT NULL, content bytea NOT NULL, file_hash text, PRIMARY KEY (scope, digest)
);
CREATE TABLE IF NOT EXISTS customer_archive_briefs (
  scope text NOT NULL, customer_key text NOT NULL, data jsonb NOT NULL, PRIMARY KEY (scope, customer_key)
);
CREATE TABLE IF NOT EXISTS customer_technical_reviews (
  scope text NOT NULL, id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  input jsonb NOT NULL, archive_source jsonb, outcome jsonb,
  PRIMARY KEY (scope, id)
);
CREATE INDEX IF NOT EXISTS customer_technical_reviews_history ON customer_technical_reviews (scope, created_at DESC, id DESC);
ALTER TABLE customer_technical_reviews ADD COLUMN IF NOT EXISTS workbook_source jsonb;
ALTER TABLE customer_technical_reviews ADD COLUMN IF NOT EXISTS process_plan jsonb;
CREATE TABLE IF NOT EXISTS customer_technical_review_workbooks (
  scope text NOT NULL, digest text NOT NULL, content bytea NOT NULL, PRIMARY KEY (scope, digest)
);
CREATE TABLE IF NOT EXISTS customer_process_comparisons (
  scope text NOT NULL, id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  demand text NOT NULL, title text NOT NULL, library_id text NOT NULL, knowledge_id text NOT NULL,
  case_count integer NOT NULL, result jsonb NOT NULL,
  PRIMARY KEY (scope, id)
);
CREATE INDEX IF NOT EXISTS customer_process_comparisons_history ON customer_process_comparisons (scope, created_at DESC, id DESC);
ALTER TABLE customer_process_comparisons ADD COLUMN IF NOT EXISTS analysis jsonb;
CREATE TABLE IF NOT EXISTS customer_review_historical_measurements (
  scope text NOT NULL, review_id uuid NOT NULL, segment integer NOT NULL,
  library_id text NOT NULL, knowledge_id text NOT NULL, result jsonb NOT NULL,
  PRIMARY KEY (scope, review_id, segment),
  FOREIGN KEY (scope, review_id) REFERENCES customer_technical_reviews (scope, id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS customer_trend_model_results (
  scope text NOT NULL, input_version text NOT NULL, result jsonb NOT NULL, PRIMARY KEY (scope, input_version)
);
`)

async function upstream(path: string, headers: Headers, body?: object, timeout = 30_000, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(timeout)
  const response = await fetch(new URL(`/api/v1${path}`, backend), {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  })
  if (!response.ok) {
    await response.body?.cancel()
    if (response.status === 401) throw new RequestError(401, 'WeKnora 登录已过期，请重新登录')
    if (response.status === 403) throw new RequestError(403, '当前账号无权访问所需 WeKnora 资料或问答功能')
    throw new RequestError(502, `WeKnora 接口请求失败（HTTP ${response.status}）`)
  }
  return response
}

async function upstreamJSON(path: string, headers: Headers, body?: object) {
  return (await upstream(path, headers, body)).json()
}

function selectLibrary(libraries: Library[], name: string) {
  const matches = libraries.filter(library => library.name === name)
  if (matches.length !== 1) throw new RequestError(409, `当前空间需有一份名称唯一且可访问的「${name}」知识库`)
  return matches[0].id
}

async function authorize(req: IncomingMessage): Promise<Principal> {
  const token = req.headers.authorization
  if (!token?.startsWith('Bearer ')) throw new RequestError(401, '请先登录 WeKnora')
  const headers: Headers = { Authorization: token }
  const selectedTenant = req.headers['x-tenant-id']
  if (typeof selectedTenant === 'string') headers['X-Tenant-ID'] = selectedTenant
  const { data } = await upstreamJSON('/auth/me', headers)
  const tenant = String(data?.tenant?.id || '')
  const user = data?.user?.id
  if (!tenant || typeof user !== 'string' || !user) throw new RequestError(403, '当前账号未选择 WeKnora 工作空间')
  headers['X-Tenant-ID'] = tenant
  const kb = await upstreamJSON('/knowledge-bases', headers)
  if (!Array.isArray(kb.data)) throw new RequestError(502, '无法读取 WeKnora 知识库清单')
  const libraries: Library[] = kb.data
  return { scope: digest(JSON.stringify([tenant, user])), headers, libraries }
}

function requireArchiveLibraries(libraries: Library[]) {
  selectLibrary(libraries, sourceNames.leads)
  selectLibrary(libraries, sourceNames.reports)
}

async function listWorkbooks(id: string, headers: Headers): Promise<KnowledgeFile[]> {
  const documents = new Map<string, KnowledgeFile>()
  for (let page = 1; ; page++) {
    const result = await upstreamJSON(`/knowledge-bases/${encodeURIComponent(id)}/knowledge?page=${page}&page_size=100`, headers)
    if (!Array.isArray(result.data)) throw new Error('WeKnora 文档清单返回无效')
    for (const file of result.data as KnowledgeFile[]) documents.set(file.id, file)
    if (result.data.length < 100 || page * 100 >= (result.total ?? result.meta?.total ?? Infinity)) break
    if (page >= 1000) throw new Error('文档清单分页超出处理范围')
  }
  return [...documents.values()].filter(file => /\.xlsx?$/i.test(file.file_name))
}

async function loadWorkbook(principal: Principal, file: KnowledgeFile) {
  if (file.parse_status !== 'completed' || file.enable_status !== 'enabled') throw new Error(`${file.file_name} 尚未完成解析或未启用`)
  const cached = file.file_hash && (await pool.query(
    'SELECT digest, content FROM customer_archive_workbooks WHERE scope=$1 AND file_hash=$2 LIMIT 1',
    [principal.scope, file.file_hash],
  )).rows[0]
  const bytes: Buffer = cached ? cached.content : Buffer.from(
    await (await upstream(`/knowledge/${encodeURIComponent(file.id)}/preview`, principal.headers, undefined, 60_000)).arrayBuffer(),
  )
  const hash = cached ? cached.digest : digest(bytes)
  const metadata: ArchiveFile = { id: file.id, digest: hash, name: file.file_name, type: /\.xls$/i.test(file.file_name) ? 'xls' : 'xlsx' }
  if (!cached) await pool.query(
    'INSERT INTO customer_archive_workbooks (scope,digest,content,file_hash) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
    [principal.scope, hash, bytes, file.file_hash || null],
  )
  return { metadata, bytes: Uint8Array.from(bytes).buffer }
}

const quickAgentSetup = new Map<string, Promise<string>>()

async function ensureQuickAgent(principal: Principal, name: string): Promise<string> {
  const { headers } = principal
  const screening = name === screeningAgent
  const tokens = screening ? 512 : 16384
  const { data } = await upstreamJSON('/agents?creator=mine', headers)
  let agent = data?.find(item => item.name === name && !item.is_builtin)
  if (!agent) {
    const { data: models } = await upstreamJSON('/models', headers)
    const usable = (models ?? []).filter(model => model.id && model.type === 'KnowledgeQA' && model.status === 'active')
    const model = usable.find(item => item.default_for?.includes('Utility')) ?? usable.find(item => item.is_default) ?? usable[0]
    if (!model) throw new Error('请先为 WeKnora 配置可用问答模型')
    const result = await upstreamJSON('/agents', headers, {
      name,
      config: {
        agent_mode: 'quick-answer', agent_type: 'custom', model_id: model.id,
        ...(screening ? { system_prompt: screeningPrompt, temperature: 0 } : {}),
        max_completion_tokens: tokens, multi_turn_enabled: false, memory_enabled: false,
        kb_selection_mode: 'none', retrieve_kb_only_when_mentioned: true, web_search_enabled: false,
      },
    })
    agent = result.data
  }
  if (!agent?.id || agent.config?.agent_mode !== 'quick-answer' || agent.config?.kb_selection_mode !== 'none' ||
    agent.config?.memory_enabled !== false || agent.config?.multi_turn_enabled !== false ||
    (screening && (!agent.config.system_prompt || agent.config.web_search_enabled)) ||
    Number(agent.config?.max_completion_tokens) < tokens) {
    throw new Error(`请检查「${name}」的问答配置，需关闭知识库、记忆和多轮历史，输出额度至少 ${tokens}`)
  }
  return agent.id
}

async function createProfileSession(principal: Principal, title = agentName, name = agentName) {
  const key = JSON.stringify([principal.scope, name])
  const pending = quickAgentSetup.get(key) ?? ensureQuickAgent(principal, name).finally(() => quickAgentSetup.delete(key))
  quickAgentSetup.set(key, pending)
  const agent = await pending
  const session = await upstreamJSON('/sessions', principal.headers, { title })
  if (!session.data?.id) throw new Error('无法创建档案整理会话')
  return { id: session.data.id, agent }
}

async function generateProfile(principal: Principal, session: { id: string; agent?: string }, query: string, signal?: AbortSignal) {
  const response = await upstream(`/knowledge-chat/${encodeURIComponent(session.id)}`, principal.headers, {
    query, agent_id: session.agent, agent_enabled: false, reasoning_effort: 'off',
    web_search_enabled: false, disable_title: true,
  }, 180_000, signal)
  return readAnswer(response)
}

async function readAnswer(response: Response, onEvent?: (event: any) => void) {
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader()
  if (!reader) throw new Error('问答接口没有返回数据流')
  let buffer = ''
  let output = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += value
      let boundary: RegExpExecArray | null
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        const frame = buffer.slice(0, boundary.index)
        buffer = buffer.slice(boundary.index + boundary[0].length)
        const payload = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
        if (!payload) continue
        const event = JSON.parse(payload)
        onEvent?.(event)
        if (event.response_type === 'answer' && typeof event.content === 'string') {
          output = event.data?.replace ? event.content : output + event.content
        } else if (event.response_type === 'complete') {
          return event.data?.final_content || output
        } else if (event.response_type === 'error' || event.response_type === 'stop') {
          throw new Error('WeKnora 问答未完成')
        }
      }
    }
    throw new Error('WeKnora 问答流中断或超时')
  } finally {
    await reader.cancel().catch(() => {})
  }
}

async function saveJob(scope: string, job: ArchiveJob) {
  await pool.query(`INSERT INTO customer_archive_publications (scope,job) VALUES ($1,$2)
    ON CONFLICT (scope) DO UPDATE SET job=EXCLUDED.job`, [scope, job])
}

const fileVersion = (items: KnowledgeFile[]) => JSON.stringify(items.map(file =>
  [file.id, file.file_name, file.file_hash || file.updated_at, file.parse_status, file.enable_status]).sort())

async function publishSnapshot(key: string, snapshot: ArchiveSnapshot | TrendSnapshot | ResearchSnapshot | ResearchDashboardSnapshot, job: ArchiveJob) {
  await pool.query('UPDATE customer_archive_publications SET snapshot=$2, job=$3 WHERE scope=$1',
    [key, snapshot, { ...job, state: 'published' }])
}

async function refreshArchive(principal: Principal, job: ArchiveJob) {
  const overviewOptions = await loadOverviewOptions()
  const [leadDocs, reportDocs] = await Promise.all([
    listWorkbooks(selectLibrary(principal.libraries, sourceNames.leads), principal.headers),
    listWorkbooks(selectLibrary(principal.libraries, sourceNames.reports), principal.headers),
  ])
  const leads = leadDocs.filter(file => file.file_name === workbookName)
  if (leads.length !== 1) throw new Error(`线索库中需有且仅有一份 ${workbookName}`)
  if (reportDocs.length === 0) throw new Error('营业报告库暂无可读取的 Excel 文件')
  const leadFile = await loadWorkbook(principal, leads[0])
  const files = [leadFile.metadata]
  const reports: ReturnType<typeof readSalesReports> = []
  for (const file of reportDocs) {
    const report = await loadWorkbook(principal, file)
    files.push(report.metadata)
    reports.push(...readSalesReports(report.bytes, file.id))
  }
  reports.sort((a, b) => (b.activityDate || b.reportDate).localeCompare(a.activityDate || a.reportDate))
  const companies = buildInsightCompanies(readSemiconLeads(leadFile.bytes), reports)
  job.total = companies.length
  await saveJob(principal.scope, job)

  const published: ArchiveSnapshot['companies'] = []
  const failed: string[] = []
  const askOverview = analysisModel(principal, '判断客户概览')
  let session: Awaited<ReturnType<typeof createProfileSession>> | undefined
  for (const company of companies) {
    const input = prepareCompany(company)
    const [cached] = (await pool.query(
      'SELECT profile FROM customer_archive_generated_profiles WHERE scope=$1 AND input_version=$2',
      [principal.scope, input.inputVersion],
    )).rows
    try {
      if (!cached) session ??= await createProfileSession(principal)
      const generated = cached?.profile ?? validateProfile(await generateProfile(principal, session!, input.query), input)
      if (!cached) await pool.query(
        'INSERT INTO customer_archive_generated_profiles VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
        [principal.scope, input.inputVersion, generated],
      )
      const archived = publishCompany(company, input, generated)
      try {
        archived.directoryOverview = summarizeCustomerOverview(await analyzeCustomerOverview(principal, company, overviewOptions, askOverview))
      } catch (error) {
        if (!(error instanceof TrendModelResponseError)) throw error
      }
      published.push(archived)
      job.done++
    } catch (error) {
      if (!session || (error instanceof RequestError && (error.status === 401 || error.status === 403))) throw error
      failed.push(`${company.name}（${error instanceof SyntaxError ? '模型返回的 JSON 不完整' : String((error as Error).message)}）`)
    }
    await saveJob(principal.scope, job)
  }

  // A complete rescan is required even when changing no data. A failed import must never erase the published list.
  const [currentLead, currentReports] = await Promise.all([
    listWorkbooks(selectLibrary(principal.libraries, sourceNames.leads), principal.headers),
    listWorkbooks(selectLibrary(principal.libraries, sourceNames.reports), principal.headers),
  ])
  if (fileVersion(leadDocs) !== fileVersion(currentLead) || fileVersion(reportDocs) !== fileVersion(currentReports)) {
    throw new Error('整理期间源文件已更新，请再次整理')
  }
  if (failed.length) throw new Error(`${failed.length} 家客户整理失败，重试会复用已经整理的结果。 ${failed.slice(0, 4).join('、')}`)
  const snapshot: ArchiveSnapshot = {
    id: job.id, publishedAt: new Date().toISOString(), leadFileId: leadFile.metadata.id, files, companies: published,
  }
  await publishSnapshot(principal.scope, snapshot, job)
}

async function loadAnalysisRecords(principal: Principal) {
  const loadLists = () => Promise.all([sourceNames.leads, sourceNames.reports].map(async name => {
    const items = await listWorkbooks(selectLibrary(principal.libraries, name), principal.headers)
    return items.filter(file => file.enable_status === 'enabled').sort((a, b) => a.id.localeCompare(b.id))
  }))
  const [leadDocs, reportDocs] = await loadLists()
  if (!leadDocs.length && !reportDocs.length) throw new Error('线索库和营业报告库暂无启用的 Excel 文件')
  const files: ArchiveFile[] = []
  const records: TrendRecord[] = []
  const leadCustomers = new Set<string>()
  let leadRows = 0
  let reportRows = 0
  for (const file of leadDocs) {
    const workbook = await loadWorkbook(principal, file)
    files.push(workbook.metadata)
    const extracted = trendWorkbookRecords(workbook.metadata, workbook.bytes, 'lead')
    for (const { source } of extracted) leadCustomers.add(normalizeCompany(source.company))
    records.push(...extracted)
    leadRows += extracted.length
  }
  for (const file of reportDocs) {
    const workbook = await loadWorkbook(principal, file)
    files.push(workbook.metadata)
    const extracted = trendWorkbookRecords(workbook.metadata, workbook.bytes, 'report')
    records.push(...extracted)
    reportRows += extracted.length
  }
  return { leadDocs, reportDocs, loadLists, files, records, leadCustomers: leadCustomers.size, leadRows, reportRows }
}

function analysisModel(principal: Principal, title: string, agent?: string) {
  let session: Awaited<ReturnType<typeof createProfileSession>> | undefined
  return async <T>(prompt: string, input: unknown, validate: (result: unknown) => T) => {
    const value = JSON.stringify(input)
    const inputVersion = digest(JSON.stringify([prompt, value]))
    const { rows } = await pool.query('SELECT result FROM customer_trend_model_results WHERE scope=$1 AND input_version=$2',
      [principal.scope, inputVersion])
    if (rows.length) {
      try { return validate(rows[0].result) }
      catch (error) { if (!(error instanceof TrendModelResponseError)) throw error }
    }
    session ??= await createProfileSession(principal, title, agent)
    const trendSession = session
    const indexedReport = Array.isArray(input) && input.length === 1 && input[0]?.kind === 'report' && Array.isArray(input[0]?.segments)
    const { raw, result } = await requestTrendResponse(prompt, value, query => generateProfile(principal, trendSession, query), validate, indexedReport)
    await pool.query(`INSERT INTO customer_trend_model_results VALUES ($1,$2,$3)
      ON CONFLICT (scope,input_version) DO UPDATE SET result=EXCLUDED.result`,
      [principal.scope, inputVersion, JSON.stringify(raw)])
    return result
  }
}

const pendingOverviews = new Map<string, Promise<CustomerOverview>>()

function analyzeCustomerOverview(principal: Principal, company: InsightCompany,
  options: Awaited<ReturnType<typeof readOverviewOptions>>, ask = analysisModel(principal, '判断客户概览')) {
  const overview = prepareCustomerOverview(company, options)
  const key = digest(JSON.stringify([principal.scope, overview.prompt, overview.input,
    company.leads.map(row => row.id), company.reports.map(row => row.id)]))
  const pending = pendingOverviews.get(key)
  if (pending) return pending
  const request = ask(overview.prompt, overview.input, overview.validate).finally(() => pendingOverviews.delete(key))
  pendingOverviews.set(key, request)
  return request
}

function loadOverviewOptions() {
  return readOverviewOptions().catch((error: Error) => {
    throw new RequestError(503, `客户概览候选值文件无效：${error.message}`)
  })
}

async function customerOverview(principal: Principal, customerKey: string, snapshotId: string) {
  const { rows } = await pool.query(`SELECT company.value AS company
    FROM customer_archive_publications AS publication, jsonb_array_elements(publication.snapshot->'companies') AS company
    WHERE publication.scope = $1 AND publication.snapshot->>'id' = $2 AND company.value->>'key' = $3`,
  [principal.scope, snapshotId, customerKey])
  const company: ArchivedCompany | undefined = rows[0]?.company
  if (!company) throw new RequestError(409, '客户档案已更新，请重新打开后再分析')
  return analyzeCustomerOverview(principal, company, await loadOverviewOptions())
    .catch(error => {
      if (error instanceof TrendModelResponseError) throw new RequestError(502, error.message)
      throw error
    })
}

async function refreshTrends(principal: Principal, job: ArchiveJob) {
  const key = publicationKey(principal.scope, 'trends')
  const { leadDocs, reportDocs, loadLists, files, records, leadCustomers, leadRows, reportRows } = await loadAnalysisRecords(principal)
  const workers = Array.from({ length: 4 }, () => analysisModel(principal, '分析客户需求趋势'))
  const ask = workers[0]
  const skippedSources: TrendSource[] = []
  const demands = await analyzeTrends(records, ask, async () => { job.done++; await saveJob(key, job) }, async total => {
    job.total = total
    await saveJob(key, job)
  }, source => skippedSources.push(source), workers)
  if (skippedSources.length) {
    throw new Error(`${skippedSources.length} 条资料未通过模型校验，保留上次结果。请重新分析以重试未通过的资料。`)
  }
  const [currentLead, currentReports] = await loadLists()
  if (fileVersion(leadDocs) !== fileVersion(currentLead) || fileVersion(reportDocs) !== fileVersion(currentReports)) {
    throw new Error('分析期间源文件已更新，请重新分析')
  }
  const counts = trendSourceCounts(records, demands, skippedSources)
  await publishSnapshot(key, { id: job.id, publishedAt: new Date().toISOString(), files, leadCustomers, leadRows, reportRows, skippedSources, demands, ...counts }, job)
}

async function trendPublication(principal: Principal) {
  const key = publicationKey(principal.scope, 'trends')
  const publication = await state(key)
  const snapshot: TrendSnapshot | null = publication.snapshot
  if (!snapshot) return publication
  const complete = snapshot.coverage && snapshot.processMentions
  if (complete && !snapshot.demands.some(d => !d.customerId || d.needsReview)) return { ...publication, snapshot: attachReportFollowUps(snapshot) }
  // Recompute from the exact published workbooks. Never overwrite the original decisions.
  const records = await recoverTrendRecords(snapshot, async file => {
    const { rows } = await pool.query('SELECT content FROM customer_archive_workbooks WHERE scope=$1 AND digest=$2', [principal.scope, file.digest])
    return rows[0] ? Uint8Array.from(rows[0].content).buffer : undefined
  }).catch(() => undefined)
  if (!records) return publication
  const counts = complete ? {} : trendSourceCounts(records, snapshot.demands, snapshot.skippedSources ?? [])
  return { ...publication, snapshot: resolveTrendReview({ ...snapshot, ...counts }, records) }
}

async function refreshResearch(principal: Principal, job: ArchiveJob) {
  const key = publicationKey(principal.scope, 'research')
  const { leadDocs, reportDocs, loadLists, files, records } = await loadAnalysisRecords(principal)
  const ask = analysisModel(principal, '研发洞察分析', '研发洞察分析')
  const skippedSources: ResearchReviewSource[] = []
  const reviewSources: ResearchReviewSource[] = []
  job.total = records.length
  await saveJob(key, job)
  const issues = await analyzeResearch(records, ask, async count => {
    job.done += count
    await saveJob(key, job)
  }, (source, reasons, retained) => {
    const list = retained ? reviewSources : skippedSources
    list.push({ ...source, reasons })
  })
  if (records.length && records.length === skippedSources.length) throw new Error('所有资料均未通过研发分析校验')
  const [currentLead, currentReports] = await loadLists()
  if (fileVersion(leadDocs) !== fileVersion(currentLead) || fileVersion(reportDocs) !== fileVersion(currentReports)) {
    throw new Error('分析期间源文件已更新，请重新分析')
  }
  await publishSnapshot(key, { id: job.id, publishedAt: new Date().toISOString(), files, issues, skippedSources, reviewSources }, job)
}

async function researchV2References(principal: Principal, topics: ResearchDashboardTopic[]) {
  const libraries = principal.libraries.flatMap<{ id: string; kind: 'meeting' | 'capability' }>(library => {
    if (library.name === sourceNames.meetings) return [{ id: library.id, kind: 'meeting' }]
    if (library.name === sourceNames.capabilities) return [{ id: library.id, kind: 'capability' }]
    return []
  })
  const requests = topics.flatMap(topic => libraries.map(async library => {
    const query = [topic.label, ...topic.metrics.slice(0, 2).map(metric => metric.label),
      library.kind === 'meeting' ? '高校 课题组 研究方向 合作验证' : '实测 工艺能力 Recipe 测量 验证条件'].join(' ')
    const result = await upstreamJSON('/knowledge-search', principal.headers, {
      query, knowledge_base_ids: [library.id], match_count: 4,
    })
    if (!Array.isArray(result.data)) throw new Error('知识检索结果格式无效')
    return (result.data as KnowledgeReferenceLike[]).flatMap(reference => {
      if (!reference.id || !reference.knowledge_id || reference.knowledge_base_id !== library.id ||
        typeof reference.content !== 'string' || !reference.content.trim()) return []
      const quote = reference.content.trim().slice(0, 1000)
      return [{ id: digest(JSON.stringify([library.id, reference.id])), kind: library.kind, topicIds: [topic.id],
        reference: {
          id: reference.id, knowledge_id: reference.knowledge_id, knowledge_base_id: library.id,
          knowledge_title: reference.knowledge_title, knowledge_filename: reference.knowledge_filename,
          source_chunk_id: reference.source_chunk_id, source_locators: reference.source_locators,
          chunk_type: reference.chunk_type, content: quote,
        }, quote }]
    })
  }))
  const results = await Promise.allSettled(requests)
  const available = results.filter(result => result.status === 'fulfilled')
  const lookup = !available.length ? 'unavailable'
    : available.length < requests.length || new Set(libraries.map(library => library.kind)).size < 2 ? 'partial'
    : 'complete'
  const evidenceById = new Map<string, (typeof available)[number]['value'][number]>()
  for (const { value } of available) for (const item of value) {
    const existing = evidenceById.get(item.id)
    if (existing) existing.topicIds.push(...item.topicIds.filter(id => !existing.topicIds.includes(id)))
    else evidenceById.set(item.id, item)
  }
  const evidence = [...evidenceById.values()]
  return { lookup, evidence } satisfies {
    lookup: ResearchDashboardSnapshot['lookup']
    evidence: Exclude<ResearchDashboardEvidence, { kind: 'row' }>[]
  }
}

async function refreshResearchV2(principal: Principal, job: ResearchDashboardJob) {
  const key = jobKey(principal, 'research-v2')
  job.phase = 'loading'
  await saveJob(key, job)
  const { leadDocs, reportDocs, loadLists, files, records } = await loadAnalysisRecords(principal)
  const ask = analysisModel(principal, '研发洞察2.0', '研发洞察2.0')
  const analysis = await analyzeResearchDashboard(records, ask,
    topics => researchV2References(principal, topics),
    async work => { Object.assign(job, work); await saveJob(key, job) })
  const [currentLead, currentReports] = await loadLists()
  if (fileVersion(leadDocs) !== fileVersion(currentLead) || fileVersion(reportDocs) !== fileVersion(currentReports)) {
    throw new Error('分析期间源文件已更新，请重新分析')
  }
  await publishSnapshot(key, { ...analysis, id: job.id, publishedAt: new Date().toISOString(), files }, job)
}

const lockKey = 'hashtextextended($1, 0)'
async function startJob(principal: Principal, kind: JobKind = 'archive') {
  const client = await pool.connect()
  const key = jobKey(principal, kind)
  let started = false
  let locked = false
  try {
    locked = (await client.query(`SELECT pg_try_advisory_lock(${lockKey}) AS locked`, [key])).rows[0].locked
    if (!locked) return
    const job: ArchiveJob = { id: randomUUID(), state: 'running', done: 0, total: 0 }
    await saveJob(key, job)
    started = true
    const refresh = { archive: refreshArchive, trends: refreshTrends, research: refreshResearch, 'research-v2': refreshResearchV2 }[kind]
    void refresh(principal, job).catch(async error => {
      await saveJob(key, {
        ...job, state: 'failed',
        error: error instanceof SyntaxError ? 'JSON 格式无效' : (error as Error).message || '整理失败',
      })
    }).finally(async () => {
      try { await client.query(`SELECT pg_advisory_unlock(${lockKey})`, [key]) }
      finally { client.release() }
    }).catch(error => console.error('Customer archive job state:', (error as Error).message))
  } finally {
    if (!started) {
      try { if (locked) await client.query(`SELECT pg_advisory_unlock(${lockKey})`, [key]) }
      finally { client.release() }
    }
  }
}

async function state(key: string) {
  const current = async () => (await pool.query('SELECT snapshot,job FROM customer_archive_publications WHERE scope=$1', [key])).rows[0]
  let row = await current()
  if (row?.job?.state === 'running') {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const { locked } = (await client.query(`SELECT pg_try_advisory_xact_lock(${lockKey}) AS locked`, [key])).rows[0]
      if (locked) {
        const job: ArchiveJob = { ...row.job, state: 'failed', error: '后台任务已中断，可以重试并复用已完成的客户结果。' }
        await client.query("UPDATE customer_archive_publications SET job=$2 WHERE scope=$1 AND job->>'id'=$3 AND job->>'state'='running'",
          [key, job, job.id])
      }
      await client.query('COMMIT')
      if (locked) row = await current()
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally { client.release() }
  }
  return { snapshot: row?.snapshot ?? null, job: row?.job ?? null }
}

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }))
}

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 2_000_000) throw new RequestError(413, '请求数据过大')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new RequestError(400, '请求内容无效') }
}

type SaveBriefRequest = Pick<SavedCustomerBrief, 'brief' | 'references' | 'inputVersion'> & { snapshotId: string }

async function saveBrief(scope: string, customerKey: string, data: SaveBriefRequest) {
  if (!data || typeof data.inputVersion !== 'string' || typeof data.snapshotId !== 'string' || !data.brief || !Array.isArray(data.references) ||
    !['demand','follow_up','technical','next_step'].every(key => {
      const section = data.brief[key]
      return typeof section?.text === 'string' && Array.isArray(section.source_ids) &&
        section.source_ids.every(id => Number.isInteger(id) && id >= 1 && id <= data.references.length)
    })) throw new RequestError(400, '简报或引用格式无效')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query('SELECT snapshot FROM customer_archive_publications WHERE scope=$1 FOR SHARE', [scope])
    const snapshot: ArchiveSnapshot | undefined = rows[0]?.snapshot
    const company = snapshot?.companies.find(item => item.key === customerKey)
    if (!snapshot || snapshot.id !== data.snapshotId || !company || company.inputVersion !== data.inputVersion) {
      throw new RequestError(409, '档案资料已更新，请刷新后重新生成简报')
    }
    const saved: SavedCustomerBrief = {
      brief: data.brief, references: data.references, inputVersion: data.inputVersion,
      savedAt: new Date().toISOString(), files: snapshot.files, leadFileId: snapshot.leadFileId,
    }
    await client.query(`INSERT INTO customer_archive_briefs VALUES ($1,$2,$3)
      ON CONFLICT (scope,customer_key) DO UPDATE SET data=EXCLUDED.data`, [scope, customerKey, saved])
    await client.query('COMMIT')
    return saved
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally { client.release() }
}

const reviewSummaryColumns = `id, created_at AS "createdAt",
  CASE WHEN input->>'kind' IN ('unrecorded', 'hypothetical') THEN 'manual' ELSE input->>'kind' END AS kind,
  input->>'company' AS company,
  COALESCE(NULLIF(btrim(outcome#>>'{agent,report,title}'), ''), input->>'title') AS title,
  input->>'customerKey' AS "customerKey",
  COALESCE(outcome->>'status', 'pending') AS status`
const reviewID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

type ReviewHistorySubmission = ReviewHistoryInput | (Omit<Extract<ReviewHistoryInput, { kind: 'manual' }>, 'kind'> & {
  kind: 'unrecorded' | 'hypothetical'
})

async function createTechnicalReview(principal: Principal, input: ReviewHistorySubmission) {
  const { scope } = principal
  if (!input || !['archive', 'manual', 'unrecorded', 'hypothetical'].includes(input.kind) ||
    typeof input.demand !== 'string' || !input.demand.trim() || input.demand.length > 30000 ||
    typeof input.title !== 'string' || !input.title.trim() || input.title.length > 300 ||
    typeof input.company !== 'string' || input.company.length > 300 ||
    (input.process !== undefined && (input.kind === 'archive' || !['etching', 'deposition'].includes(input.process))) ||
    (input.kind === 'archive' ? typeof input.customerKey !== 'string' || !input.customerKey : input.customerKey !== undefined)) {
    throw new RequestError(400, '技术初审需求格式无效')
  }
  let archiveSource
  if (input.kind === 'archive') {
    requireArchiveLibraries(principal.libraries)
    const { rows } = await pool.query('SELECT snapshot FROM customer_archive_publications WHERE scope=$1', [scope])
    const snapshot: ArchiveSnapshot | undefined = rows[0]?.snapshot
    const company = snapshot?.companies.find(company => company.key === input.customerKey)
    if (!snapshot || snapshot.id !== input.snapshotId || !company || company.inputVersion !== input.inputVersion) {
      throw new RequestError(409, '客户档案已更新，请刷新后再试')
    }
    archiveSource = { files: snapshot.files, leadFileId: snapshot.leadFileId }
  }
  let refusal: string | null
  try {
    refusal = await screenDemand(input.demand, async () => {
      const session = await createProfileSession(principal, '初审受理判断', screeningAgent)
      const query = JSON.stringify({
        demand: input.demand, process: input.process,
        instructions: '材料化学式和掺杂前缀（如 p-GaN、n-SiC）本身就是加工对象，无需再给出具体器件。多项需求只摘取第一组完整的 subject 和 goal 原文。仅有速率或预算，没有对象或目标时仍应拒绝。仅返回分类 JSON。',
      })
      return generateProfile(principal, session, query, AbortSignal.timeout(25_000))
    })
  } catch (error) {
    if (error instanceof RequestError) throw error
    throw new RequestError(503, '暂时无法判断受理条件，未发起初审，请稍后重试。')
  }
  if (refusal) throw new RequestError(422, refusal)
  const record: ReviewHistoryInput = input.kind === 'archive' ? input : { ...input, kind: 'manual' }
  const { rows } = await pool.query(`INSERT INTO customer_technical_reviews (scope, id, input, archive_source)
    VALUES ($1, $2, $3, $4) RETURNING ${reviewSummaryColumns}`, [scope, randomUUID(), record, archiveSource])
  return rows[0]
}

function visibleReviewOutcome(outcome: ReviewHistoryOutcome | null, libraries: Library[]) {
  if (outcome?.status !== 'completed' && outcome?.status !== 'partial') return outcome
  const allowed = new Set(libraries.map(library => library.id))
  const canRead = (item: KnowledgeReferenceLike) => allowed.has(item.knowledge_base_id || '')
  const workbook = outcome.workbook?.filter(record => canRead(record.source))
  if (!outcome.review) return { ...outcome, workbook }
  const references = outcome.references.map(reference =>
    reference.kind === 'capability' && !canRead(reference.item) ? { kind: 'capability', item: {} } : reference)
  const hasCapability = (id: number) => {
    const reference = references[id - 1]
    return reference?.kind === 'capability' && 'knowledge_id' in reference.item && !!reference.item.knowledge_id
  }
  return { ...outcome, workbook, references, review: { ...outcome.review, requirements: outcome.review.requirements.map(requirement => ({
    ...requirement,
    evidence: requirement.evidence && hasCapability(requirement.evidence.source_id) ? requirement.evidence : null,
    related_source_id: requirement.related_source_id && hasCapability(requirement.related_source_id) ? requirement.related_source_id : undefined,
  })) } }
}

function validReviewOutcome(outcome: ReviewHistoryOutcome) {
  if (!outcome || typeof outcome !== 'object' || 'agent' in outcome) return false
  if (outcome.status === 'interrupted') return true
  if (outcome.status === 'failed') return typeof outcome.error === 'string' && outcome.error.length <= 1000
  if (outcome.status !== 'completed' && outcome.status !== 'partial') return false
  if (outcome.notice !== undefined && (typeof outcome.notice !== 'string' || outcome.notice.length > 1000)) return false
  if (outcome.workbook !== undefined && (!Array.isArray(outcome.workbook) || !outcome.workbook.length ||
    outcome.workbook.some(row => !row?.source || !Array.isArray(row.metrics)))) return false
  if (outcome.review === undefined) return !!outcome.workbook
  return Array.isArray(outcome.review?.requirements) &&
    outcome.review.requirements.every(requirement => !!requirement) && Array.isArray(outcome.review.questions) &&
    Array.isArray(outcome.references) && outcome.references.every(reference =>
      reference?.kind && (reference.kind !== 'capability' || reference.item))
}

async function technicalReviewWorkbook(req: IncomingMessage, res: ServerResponse, principal: Principal, id: string) {
  const { scope, libraries } = principal
  const requestedId: unknown = req.method === 'POST' ? (await readBody(req))?.knowledgeId : undefined
  if (req.method === 'POST' && (typeof requestedId !== 'string' || !/^[\w-]{1,200}$/.test(requestedId))) {
    throw new RequestError(400, '缺少刻蚀原表标识')
  }
  const readVersion = async () => {
    const { rows } = await pool.query(`SELECT input->>'kind' AS kind, workbook_source AS source, content
      FROM customer_technical_reviews r LEFT JOIN customer_technical_review_workbooks w
      ON w.scope=r.scope AND w.digest=r.workbook_source->>'digest' WHERE r.scope=$1 AND r.id=$2`, [scope, id])
    if (!rows.length) throw new RequestError(404, '未找到初审记录')
    const record = rows[0] as { kind: string; source: ReviewWorkbookSource | null; content: Buffer | null }
    if (record.kind === 'archive') requireArchiveLibraries(libraries)
    if (record.source && !libraries.some(library => library.id === record.source?.libraryId)) {
      throw new RequestError(403, '当前账号无权查看本次初审使用的刻蚀原表')
    }
    if (record.source && typeof requestedId === 'string' && record.source.knowledgeId !== requestedId) {
      throw new RequestError(409, '本次初审已登记另一份刻蚀原表')
    }
    return record
  }
  let record = await readVersion()
  if (!record.source && typeof requestedId === 'string') {
    const path = `/knowledge/${encodeURIComponent(requestedId)}`
    const { data: file } = await upstreamJSON(path, principal.headers)
    if (file?.file_name !== etchingWorkbookName || !libraries.some(library => library.id === file.knowledge_base_id)) {
      throw new RequestError(403, '当前账号无权读取该刻蚀原表')
    }
    const bytes = Buffer.from(await (await upstream(`${path}/preview`, principal.headers, undefined, 60_000)).arrayBuffer())
    const source: ReviewWorkbookSource = { digest: digest(bytes), libraryId: file.knowledge_base_id, knowledgeId: requestedId }
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const { rowCount } = await client.query(`UPDATE customer_technical_reviews SET workbook_source=$3
        WHERE scope=$1 AND id=$2 AND workbook_source IS NULL AND outcome IS NULL`, [scope, id, source])
      if (rowCount) await client.query(`INSERT INTO customer_technical_review_workbooks (scope,digest,content)
        VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [scope, source.digest, bytes])
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally { client.release() }
    record = await readVersion()
  }
  if (!record.content) throw new RequestError(404, '此初审未保存当时的刻蚀原表版本')
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, no-store' })
  return res.end(record.content)
}

const provisioning = new Map<string, Promise<string>>()
const runningReviews = new Map<string, Promise<ReviewHistoryOutcome>>()

async function ensureReviewAgent({ headers }: Principal, ids: string[]): Promise<string> {
  const { data } = await upstreamJSON('/agents?creator=mine', headers)
  const agents = data.filter(item => item.name === reviewAgentName && !item.is_builtin)
  let agent = agents[0]
  if (!agent) {
    const { data: models } = await upstreamJSON('/models', headers)
    const active = models.filter(m => m.id && m.type === 'KnowledgeQA' && m.status === 'active')
    const model = active.find(m => m.is_default) ?? active[0]
    const rerankers = models.filter(m => m.id && m.type === 'Rerank' && m.status === 'active')
    const reranker = rerankers.find(m => m.is_default) ?? rerankers[0]
    if (!reranker) throw new RequestError(409, '请先配置可用的 WeKnora 重排序模型')
    if (!model) throw new RequestError(409, '请先配置可用的 WeKnora 问答模型')
    agent = (await upstreamJSON('/agents', headers, {
      name: reviewAgentName, config: {
        agent_mode: 'smart-reasoning', agent_type: 'custom', model_id: model.id, rerank_model_id: reranker.id, system_prompt: reviewPrompt,
        max_iterations: 2, max_completion_tokens: 16384, temperature: 0.1, allowed_tools: ['search_knowledge', 'read_document'],
        knowledge_bases: ids, kb_selection_mode: 'selected', retrieve_kb_only_when_mentioned: false,
        multi_turn_enabled: false, memory_enabled: false, web_search_enabled: false,
        skills_selection_mode: 'none', mcp_selection_mode: 'none',
      },
    })).data
  }
  const cfg = agent?.config
  if (agents.length > 1 || !agent?.id || cfg?.agent_mode !== 'smart-reasoning' || !cfg.system_prompt || !cfg.rerank_model_id ||
    cfg.kb_selection_mode !== 'selected' || cfg.knowledge_bases?.length !== ids.length ||
    !ids.every(id => cfg.knowledge_bases.includes(id)) || cfg.web_search_enabled || cfg.memory_enabled ||
    cfg.web_fetch_enabled || cfg.skills_selection_mode !== 'none' || cfg.mcp_selection_mode !== 'none' ||
    !cfg.allowed_tools?.length || cfg.allowed_tools.some(tool => !['search_knowledge','read_document'].includes(tool))) {
    throw new RequestError(409, '请核对「ULVAC 技术初审专家」的唯一性、提示词、三个知识库和工具配置')
  }
  return agent.id
}

async function checkAgentSources(principal: Principal, result: AgentResult) {
  const { report, references } = result
  const citations = [...report.cases, ...report.metrics.flatMap(m => m.comparisons)].flatMap(item => item.citations)
  await Promise.all(references.map(async ref => {
    if (!ref.id || !principal.libraries.some(lib => lib.id === ref.knowledge_base_id)) throw new Error()
    const { data } = await upstreamJSON('/chunks/by-id/' + encodeURIComponent(ref.id), principal.headers)
    if (!data?.is_enabled || data.id !== ref.id || data.knowledge_id !== ref.knowledge_id ||
      data.knowledge_base_id !== ref.knowledge_base_id ||
      citations.some(c => c.chunk_id === ref.id && c.quote && !data.content?.includes(c.quote))) throw new Error()
  }))
}

// Search can return several adjacent chunks under the best hit's ID. Only expose
// individual native chunks already present in that hit, never the whole file.
async function reviewPassages(principal: Principal, hits: KnowledgeReferenceLike[]) {
  const pages = new Map<string, Promise<KnowledgeReferenceLike[]>>()
  const groups = await Promise.all(hits.map(async hit => {
    if (hit.chunk_type !== 'text' || !hit.knowledge_id || !hit.content || hit.content.length < 500) return [hit]
    const page = Math.floor(Math.max(0, hit.chunk_index || 0) / 20) + 1
    const path = '/chunks/' + encodeURIComponent(hit.knowledge_id) + '?page=' + page + '&page_size=20'
    if (!pages.has(path)) pages.set(path, upstreamJSON(path, principal.headers).then(({ data }) =>
      Array.isArray(data) ? data.filter(chunk => chunk.is_enabled) : []))
    const chunks = await pages.get(path)!
    return splitSearchHit(hit, chunks)
  }))
  return [...groups.flatMap(items => items.slice(0, 1)), ...groups.flatMap(items => items.slice(1))]
}

async function generateAgentReview(principal: Principal, input: ReviewHistoryInput): Promise<AgentResult> {
  const { scope, headers } = principal
  const ids = [sourceNames.capabilities, depositionJournalLibrary, sourceNames.meetings]
    .map(name => selectLibrary(principal.libraries, name))
  const pending = provisioning.get(scope) ?? ensureReviewAgent(principal, ids).finally(() => provisioning.delete(scope))
  provisioning.set(scope, pending)
  const agent_id = await pending
  const refs = new Map<string, KnowledgeReferenceLike>()
  function collect(items: (KnowledgeReferenceLike & { chunk_id?: string })[]) {
    if (!Array.isArray(items)) return
    for (const item of items) {
      const id = item.chunk_id || item.id
      if (!id || !item.knowledge_id || !ids.includes(item.knowledge_base_id || '') || (!item.content && !item.chunk_type?.startsWith('image_')) || refs.has(id)) continue
      refs.set(id, { id, knowledge_id: item.knowledge_id, knowledge_base_id: item.knowledge_base_id,
        knowledge_filename: item.knowledge_filename, knowledge_title: item.knowledge_title, chunk_type: item.chunk_type, chunk_index: item.chunk_index,
        source_locators: item.source_locators, source_chunk_id: item.source_chunk_id, content: item.content })
    }
  }
  const groups = await Promise.all(ids.map(async id => (await upstreamJSON('/knowledge-search', headers, {
    query: input.demand.slice(0, 440), knowledge_base_ids: [id], match_count: 4,
  })).data))
  groups.forEach(collect)
  const nativeHits = await reviewPassages(principal, [...refs.values()])
  refs.clear()
  collect(nativeHits)
  let correction = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const passages = Array.from(refs.values()).slice(0, 24).map(ref => ({
      chunk_id: ref.id, library: principal.libraries.find(lib => lib.id === ref.knowledge_base_id)?.name,
      title: ref.knowledge_title, content: ref.content?.slice(0, 1400),
    }))
    const query = JSON.stringify({
      demand: input.demand, process: input.process, contract: reviewContract, passages, correction, instructions: reviewInstructions,
    })
    const sessionId = (await upstreamJSON('/sessions', headers, { title: '技术初审 · ' + input.title.slice(0, 50) })).data?.id
    if (!sessionId) throw new RequestError(502, '创建初审会话失败')
    const response = await upstream('/agent-chat/' + encodeURIComponent(sessionId), headers, {
      query, agent_id, agent_enabled: true, knowledge_base_ids: ids, web_search_enabled: false, disable_title: true,
    }, 180_000)
    let messageId = ''
    let output: string
    try {
      output = await readAnswer(response, event => {
        messageId = event.assistant_message_id || messageId
        if (event.finish_reason === 'incomplete') throw new RequestError(502, '智能体回答中断，请重试')
        collect(event.knowledge_references)
        collect(event.data?.references)
        collect(event.data?.results)
      })
    } catch (error) {
      if (attempt > 0) throw error
      correction = '上次回答中断。请精简引文并返回完整 JSON。'
      continue
    }
    try {
      const result = { ...parseAgentReview(output, input.demand, [...refs.values()]), sessionId, messageId }
      await checkAgentSources(principal, result)
      return result
    } catch (error) {
      correction = '请重新生成完整 JSON。上次校验失败，' +
        (error instanceof SyntaxError ? 'JSON 语法错误' : (error as Error).message || '原文已失效')
    }
  }
  throw new RequestError(502, '初审结果未通过校验，请重试。' + correction.split('失败，').pop()?.slice(0, 120))
}

async function saveAgentReview(principal: Principal, id: string): Promise<ReviewHistoryOutcome> {
  const { scope } = principal
  const { rows: [record] } = await pool.query('SELECT input,outcome FROM customer_technical_reviews WHERE scope=$1 AND id=$2', [scope, id])
  if (!record) throw new RequestError(404, '未找到初审记录')
  if (record.input.kind === 'archive') requireArchiveLibraries(principal.libraries)
  if (record.outcome) throw new RequestError(409, '初审已结束，请打开历史记录')
  let outcome: ReviewHistoryOutcome
  try {
    outcome = { status: 'completed', agent: await generateAgentReview(principal, record.input) }
  } catch (error) {
    outcome = { status: 'failed', error: error instanceof RequestError ? error.message : '智能体未完成初审，请稍后重试。' }
  }
  const { rowCount } = await pool.query('UPDATE customer_technical_reviews SET outcome=$3 WHERE scope=$1 AND id=$2 AND outcome IS NULL',
    [scope, id, outcome])
  if (!rowCount) throw new RequestError(409, '初审已更新，请打开历史记录')
  return outcome
}

async function technicalReviewHistory(req: IncomingMessage, res: ServerResponse, principal: Principal, url: URL, id?: string) {
  const { scope } = principal
  if (!id && req.method === 'POST') return json(res, 201, await createTechnicalReview(principal, await readBody(req)))
  if (!id && req.method === 'GET') {
    const before = url.searchParams.get('before')
    const customer = url.searchParams.get('customer')
    const canReadArchive = [sourceNames.leads, sourceNames.reports].every(name =>
      principal.libraries.filter(library => library.name === name).length === 1)
    if (customer && !canReadArchive) requireArchiveLibraries(principal.libraries)
    if (before && !reviewID.test(before)) throw new RequestError(400, '初审列表分页参数无效')
    const { rows } = await pool.query(`SELECT ${reviewSummaryColumns} FROM customer_technical_reviews
      WHERE scope=$1 AND ($2::text IS NULL OR input->>'customerKey'=$2)
      AND ($4::boolean OR input->>'kind'<>'archive')
      AND ($3::uuid IS NULL OR (created_at, id) < (SELECT created_at, id FROM customer_technical_reviews WHERE scope=$1 AND id=$3))
      ORDER BY created_at DESC, id DESC LIMIT 21`, [scope, customer, before, canReadArchive])
    return json(res, 200, { records: rows.slice(0, 20), more: rows.length > 20 })
  }
  if (id && req.method === 'GET') {
    const { rows } = await pool.query(`SELECT ${reviewSummaryColumns}, input->>'demand' AS demand, input->>'process' AS process,
      archive_source AS "archiveSource", workbook_source IS NOT NULL AS "workbookSaved", outcome
      FROM customer_technical_reviews WHERE scope=$1 AND id=$2`, [scope, id])
    if (!rows.length) return json(res, 404, '未找到初审记录')
    const record = rows[0]
    if (record.kind === 'archive') requireArchiveLibraries(principal.libraries)
    if (record.outcome?.agent) {
      try {
        await checkAgentSources(principal, record.outcome.agent)
      } catch {
        return json(res, 200, { ...record, outcome: { status: 'failed', error: '引用已变化或暂时无法访问，已隐藏初审内容。' } })
      }
      return json(res, 200, record)
    }
    return json(res, 200, { ...record, outcome: visibleReviewOutcome(record.outcome, principal.libraries) })
  }
  if (id && req.method === 'POST') {
    const outcome: ReviewHistoryOutcome = await readBody(req)
    if (!validReviewOutcome(outcome)) throw new RequestError(400, '技术初审结果格式无效')
    const { rowCount } = await pool.query(`UPDATE customer_technical_reviews SET outcome=COALESCE(outcome, $3::jsonb)
      WHERE scope=$1 AND id=$2`, [scope, id, outcome])
    return rowCount ? json(res, 200, null) : json(res, 404, '未找到初审记录')
  }
  return json(res, 405, '不支持此操作')
}

const processComparisonSummary = `id, created_at AS "createdAt", title, case_count AS "caseCount"`
const processComparisonDetail = `${processComparisonSummary}, demand, library_id AS "libraryId", knowledge_id AS "knowledgeId", result, analysis`
const visibleComparison = (libraries: '$2' | '$3') => `(library_id=ANY(${libraries}::text[]) OR
  (analysis->'entries' IS NOT NULL AND (
    EXISTS (SELECT 1 FROM jsonb_array_elements(analysis->'entries') entry WHERE entry->>'libraryId'=ANY(${libraries}::text[]))
    OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(analysis->'entries') entry WHERE entry ? 'libraryId')
  )))`

async function readSavedProcessComparison(principal: Principal, id: string) {
  const { rows: [saved] } = await pool.query<SavedProcessComparison>(`SELECT ${processComparisonDetail} FROM customer_process_comparisons
    WHERE scope=$1 AND id=$2 AND ${visibleComparison('$3')}`, [principal.scope, id, principal.libraries.map(library => library.id)])
  if (!saved) return
  if (saved.analysis?.entries) {
    const entries = await Promise.all(saved.analysis.entries.map(async (entry: ReviewHistoricalEntry): Promise<ReviewHistoricalEntry> => {
      if (!entry.result) return entry
      if (!await canReadComparison(principal, entry)) return { process: entry.process, error: '当前账号无法访问本次对照使用的实测资料。' }
      return { ...entry, result: await recheckEtchingFollowUp(principal, entry) }
    }))
    return { ...saved, analysis: { ...saved.analysis, entries } }
  }
  if (await canReadComparison(principal, saved)) return { ...saved, result: await recheckEtchingFollowUp(principal, saved) }
}

async function comparisonFiles(principal: Principal, libraryId: string, filename: string) {
  const query = new URLSearchParams({ keyword: filename, page: '1', page_size: '100' })
  const files = await upstreamJSON(`/knowledge-bases/${encodeURIComponent(libraryId)}/knowledge?${query}`, principal.headers)
  return (Array.isArray(files.data) ? files.data as KnowledgeFile[] : []).filter(file =>
    file.file_name === filename && file.parse_status === 'completed' && file.enable_status === 'enabled')
}

async function lookupComparisonReport(principal: Principal, libraryId: string, report: { filename: string; hash: string }) {
  const candidates = (await comparisonFiles(principal, libraryId, report.filename)).filter(file => file.file_hash === report.hash)
  if (candidates.length > 1) throw new RequestError(409, '知识库中有多份相同版本的成膜实测报告，请核对重复文档。')
  return candidates[0]
}

type LoadedComparison = { result: ProcessComparisonResult; libraryId: string; knowledgeId: string }
type ProcessDemandGroup = ProcessDemandPlan['groups'][number]

async function planProcessDemand(principal: Principal, demand: string, selected?: ProcessKind, review = false) {
  const fallback = ruleProcessDemandPlan(demand, selected, review)
  const signal = AbortSignal.timeout(22_000)
  let sessionId: string | undefined
  try {
    const response = await upstream('/sessions', principal.headers, { title: '工艺需求提取' }, 22_000, signal)
    const session = await response.json()
    if (typeof session.data?.id !== 'string' || !session.data.id) return fallback
    sessionId = session.data.id
    const output = await generateProfile(principal, { id: sessionId }, processExtractionQuery(demand, selected), signal)
    return parseProcessDemandExtraction(output, demand, fallback, selected) ?? fallback
  } catch {
    return fallback
  } finally {
    if (sessionId) {
      const url = new URL(`/api/v1/sessions/${encodeURIComponent(sessionId)}`, backend)
      const response = await fetch(url, {
        method: 'DELETE', headers: principal.headers, signal: AbortSignal.timeout(2_000),
      }).catch(() => undefined)
      await response?.body?.cancel().catch(() => {})
    }
  }
}

async function canReadComparison(principal: Principal, comparison: LoadedComparison) {
  if (!principal.libraries.some(library => library.id === comparison.libraryId)) return false
  if (comparison.result.process !== 'deposition' || !comparison.result.cases.some(({ item }) => item.material === 'TiN')) return true
  const source = await lookupComparisonReport(principal, comparison.libraryId, tinReport)
  return source?.id === comparison.knowledgeId
}

async function readEtchingChunk(principal: Principal, source: {
  chunkId: string; knowledgeId: string; knowledgeBaseId?: string
}, signal: AbortSignal) {
  const response = await upstream(`/chunks/by-id/${encodeURIComponent(source.chunkId)}`, principal.headers, undefined, 7000, signal)
  const { data: chunk } = await response.json() as { data?: EtchingSourceChunk }
  if (chunk?.id === source.chunkId && chunk.knowledge_id === source.knowledgeId
    && chunk.knowledge_base_id === source.knowledgeBaseId && chunk.chunk_type === 'text' && chunk.is_enabled) return chunk
}

async function recheckEtchingFollowUp(principal: Principal, { result, libraryId }: LoadedComparison): Promise<ProcessComparisonResult> {
  if (!result.followUp?.some(entry => entry.evidence.length)) return result
  const signal = AbortSignal.timeout(5000)
  const documents = new Map<string, Promise<boolean>>()
  const chunks = new Map<string, Promise<EtchingSourceChunk | undefined>>()
  const followUp = await Promise.all(result.followUp.map(async entry => {
    const evidence = await Promise.all(entry.evidence.map(async item => {
      const { source } = item
      if (source.knowledgeBaseId !== libraryId) return
      try {
        if (!documents.has(source.knowledgeId)) documents.set(source.knowledgeId, (async () => {
          const response = await upstream(`/knowledge/${encodeURIComponent(source.knowledgeId)}`, principal.headers, undefined, 5000, signal)
          const { data: doc } = await response.json()
          return doc?.knowledge_base_id === libraryId && doc.enable_status === 'enabled' && doc.parse_status === 'completed'
        })())
        if (!chunks.has(source.chunkId)) chunks.set(source.chunkId, readEtchingChunk(principal, source, signal))
        const [enabled, chunk] = await Promise.all([documents.get(source.knowledgeId), chunks.get(source.chunkId)])
        if (enabled && chunk?.content_revision === item.revision) return item
      } catch { return }
    }))
    const current = evidence.filter(item => item !== undefined)
    return { ...entry, status: current.length === evidence.length ? entry.status : 'unavailable' as const, evidence: current }
  }))
  return { ...result, followUp }
}

async function etchingComparison(principal: Principal, { demand, extraction }: ProcessDemandGroup): Promise<LoadedComparison> {
  const libraryId = selectLibrary(principal.libraries, sourceNames.capabilities)
  const candidates = await comparisonFiles(principal, libraryId, etchingEvidenceFilename)
  if (candidates.length !== 1) {
    throw new RequestError(409, candidates.length
      ? `设备工艺能力库中有多份已启用的《${etchingEvidenceFilename}》，请确认用于对照的版本。`
      : `设备工艺能力库中未找到已完成解析且已启用的《${etchingEvidenceFilename}》。`)
  }
  const [source] = candidates
  const maxBytes = 8 * 1024 * 1024
  if ((source.file_size ?? 0) > maxBytes) throw new RequestError(413, '刻蚀资料超过工艺对照可读取的大小')
  const response = await upstream(`/knowledge/${encodeURIComponent(source.id)}/preview`, principal.headers, undefined, 60_000)
  const bytes = await response.arrayBuffer()
  if (bytes.byteLength > maxBytes) throw new RequestError(413, '刻蚀资料超过工艺对照可读取的大小')
  let result: ProcessComparisonResult
  try {
    result = compareEtchingDemand(readEtchingCaseDocument(new TextDecoder().decode(bytes)), demand, extraction)
  } catch (error) {
    throw new RequestError(422, error instanceof Error ? error.message : '刻蚀资料格式无效')
  }
  const signal = AbortSignal.timeout(8000)
  result.followUp = await findEtchingFollowUp(result, demand, extraction, libraryId, async (query, matchCount) => {
    const response = await upstream('/knowledge-search', principal.headers, {
      query, knowledge_base_ids: [libraryId], match_count: matchCount,
    }, 8000, signal)
    const { data } = await response.json()
    if (!Array.isArray(data)) throw new Error('知识检索结果格式无效')
    return data
  }, source => readEtchingChunk(principal, source, signal))
  return { result, libraryId, knowledgeId: source.id }
}

async function depositionComparison(principal: Principal, { demand, extraction }: ProcessDemandGroup): Promise<LoadedComparison> {
  const materials = depositionMaterials(extraction?.material ?? demand)
  const [material] = materials
  const isTin = materials.length === 1 && material === 'TiN'
  const libraryId = selectLibrary(principal.libraries, isTin ? sourceNames.capabilities : depositionJournalLibrary)
  const bindSource = (samples: (Omit<DepositionCase, 'source' | 'pictures' | 'historicalRequirements'>
    & { page: number; reference: string })[], knowledgeId: string): DepositionCase[] =>
    samples.map(({ page, reference, ...sample }) => ({
      ...sample, historicalRequirements: '', pictures: [], source: { libraryId, knowledgeId, page, reference },
    }))
  let cases: DepositionCase[] = []
  let sourceUnavailable = false
  if (isTin) {
    const doc = await lookupComparisonReport(principal, libraryId, tinReport)
    if (doc) {
      const data = await upstreamJSON(`/chunks/${encodeURIComponent(doc.id)}?page=1&page_size=100`, principal.headers)
      const chunks = Array.isArray(data.data) ? data.data.filter(chunk => Number.isInteger(chunk.chunk_index) && typeof chunk.content === 'string') : []
      cases = bindSource(readTiNDepositionSamples(chunks), doc.id)
    }
    sourceUnavailable = !cases.length
  } else if (materials.length === 1) {
    const reports = depositionReports.filter(report => report.samples.some(sample => sample.material === material))
    cases = (await Promise.all(reports.map(async report => {
      const doc = await lookupComparisonReport(principal, libraryId, report)
      return doc ? bindSource(report.samples.filter(sample => sample.material === material), doc.id) : []
    }))).flat()
    sourceUnavailable = reports.length > 0 && !cases.length
  }
  const result = compareDepositionDemand(cases, demand, sourceUnavailable, extraction)
  return { result, libraryId, knowledgeId: result.cases[0]?.item.source?.knowledgeId ?? '' }
}

async function runProcessDemand(principal: Principal, group: ProcessDemandGroup) {
  const loaded = group.process === 'deposition' ? await depositionComparison(principal, group)
    : await etchingComparison(principal, group)
  if (group.extraction) {
    const { quote, material, conditions } = group.extraction
    loaded.result.requirement = { quote, material, conditions }
  }
  return loaded
}

async function readReviewHistoricalMeasurements(principal: Principal, id: string): Promise<ReviewHistoricalMeasurements> {
  const { scope } = principal
  const { rows: [review] } = await pool.query<{
    kind: string; demand: string; process: ProcessKind | null; plan: ProcessDemandPlan | null
  }>(`SELECT input->>'kind' AS kind, input->>'demand' AS demand, input->>'process' AS process, process_plan AS plan
    FROM customer_technical_reviews WHERE scope=$1 AND id=$2`, [scope, id])
  if (!review) throw new RequestError(404, '未找到初审记录')
  if (review.kind === 'archive') requireArchiveLibraries(principal.libraries)
  const { rows } = await pool.query<LoadedComparison & { segment: number }>(`SELECT segment,
    library_id AS "libraryId", knowledge_id AS "knowledgeId", result
    FROM customer_review_historical_measurements WHERE scope=$1 AND review_id=$2`, [scope, id])
  const snapshots = new Map(rows.map(row => [row.segment, row]))
  let plan = review.plan
  if (!plan) {
    const selected = review.process ?? undefined
    const proposed = rows.length ? ruleProcessDemandPlan(review.demand, undefined, true)
      : await planProcessDemand(principal, review.demand, selected, true)
    const { rows: [saved] } = await pool.query(`UPDATE customer_technical_reviews SET process_plan=COALESCE(process_plan,$3::jsonb)
      WHERE scope=$1 AND id=$2 RETURNING process_plan`, [scope, id, proposed])
    if (!saved) throw new RequestError(404, '未找到初审记录')
    plan = saved.process_plan as ProcessDemandPlan
  }
  const { groups, ambiguous, method } = plan
  const entries = await Promise.all(groups.map(async (group, segment): Promise<ReviewHistoricalEntry> => {
    const { process } = group
    try {
      let comparison = snapshots.get(segment)
      if (!comparison) {
        const loaded = await runProcessDemand(principal, group)
        if (!loaded.result.cases.length && !loaded.result.followUp?.some(item => item.evidence.length)) {
          return { process, ...loaded }
        }
        const { rows: [saved] } = await pool.query<LoadedComparison & { segment: number }>(`INSERT INTO customer_review_historical_measurements
          (scope, review_id, segment, library_id, knowledge_id, result) VALUES ($1,$2,$3,$4,$5,$6)
          ON CONFLICT (scope, review_id, segment) DO UPDATE SET segment=EXCLUDED.segment
          RETURNING segment, library_id AS "libraryId", knowledge_id AS "knowledgeId", result`,
        [scope, id, segment, loaded.libraryId, loaded.knowledgeId, loaded.result])
        comparison = saved
      }
      if (!await canReadComparison(principal, comparison)) {
        return { process, error: '当前账号无法访问本次对照使用的实测资料。' }
      }
      const { libraryId, knowledgeId } = comparison
      return { process, libraryId, knowledgeId, result: await recheckEtchingFollowUp(principal, comparison) }
    } catch (error) {
      const message = error instanceof RequestError ? error.message : '暂时无法读取历史实测，请重试。'
      if (!(error instanceof RequestError)) console.error('读取初审历史实测失败', error)
      return { process, error: message }
    }
  }))
  return { entries, ambiguous, method }
}

async function createSavedProcessComparison(principal: Principal, input: unknown) {
  const { id, demand: rawDemand, process: selected } = (input ?? {}) as { id?: unknown; demand?: unknown; process?: unknown }
  if (typeof id !== 'string' || !reviewID.test(id) || typeof rawDemand !== 'string' || !rawDemand.trim() || rawDemand.length > 3000
    || (selected !== undefined && selected !== 'etching' && selected !== 'deposition')) {
    throw new RequestError(400, '工艺对照需求格式无效')
  }
  const demand = rawDemand.trim()
  const legacyProcess = ruleProcessDemandPlan(demand, selected).groups[0]?.process ?? 'etching'
  const agrees = (saved: SavedProcessComparison) => saved.demand === demand && (saved.analysis
    ? saved.analysis.selected === (selected ?? null) : (saved.result.process ?? 'etching') === legacyProcess)
  const existing = await readSavedProcessComparison(principal, id)
  if (existing) {
    if (!agrees(existing)) throw new RequestError(409, '这次对照已登记另一条需求')
    return existing
  }
  const plan = await planProcessDemand(principal, demand, selected)
  const analysis: NonNullable<SavedProcessComparison['analysis']> = { selected: selected ?? null, method: plan.method, ambiguous: plan.ambiguous }
  let snapshot: LoadedComparison = { result: { cases: [], targets: [], message: '' }, libraryId: '', knowledgeId: '' }
  let caseCount = 0
  let materials: string[] = []
  let processTitle = '工艺对照'
  if (plan.groups.length === 1) {
    const [group] = plan.groups
    snapshot = await runProcessDemand(principal, group)
    caseCount = snapshot.result.cases.length
    materials = snapshot.result.cases.map(({ item }) => item.material)
    processTitle = group.process === 'deposition' ? '成膜对照' : '刻蚀对照'
  } else {
    analysis.entries = await Promise.all(plan.groups.map(async (group): Promise<ReviewHistoricalEntry> => {
      try {
        const loaded = await runProcessDemand(principal, group)
        return { process: group.process, ...loaded }
      } catch (error) {
        if (!(error instanceof RequestError)) console.error('读取历史实测失败', error)
        return { process: group.process, error: error instanceof RequestError ? error.message : '暂时无法读取历史实测，请重试。' }
      }
    }))
    const cases = analysis.entries.flatMap(entry => entry.result?.cases ?? [])
    materials = cases.map(({ item }) => item.material)
    caseCount = cases.length
  }
  const { result, libraryId, knowledgeId } = snapshot
  const matchTitle = [...new Set(materials)].join(' / ')
  const title = matchTitle ? `${matchTitle} ${processTitle}` : processTitle
  const { rows } = await pool.query(`INSERT INTO customer_process_comparisons
    (scope, id, demand, title, library_id, knowledge_id, case_count, result, analysis)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (scope,id) DO NOTHING RETURNING ${processComparisonDetail}`,
  [principal.scope, id, demand, title, libraryId, knowledgeId, caseCount, result, analysis])
  if (rows.length) return rows[0]
  const saved = await readSavedProcessComparison(principal, id)
  if (saved && agrees(saved)) return saved
  throw new RequestError(409, '这次对照已登记另一条需求')
}

async function processComparisonHistory(req: IncomingMessage, res: ServerResponse, principal: Principal, url: URL, id?: string) {
  if (!id && req.method === 'POST') return json(res, 201, await createSavedProcessComparison(principal, await readBody(req)))
  if (id && req.method === 'GET') {
    const saved = await readSavedProcessComparison(principal, id)
    return saved ? json(res, 200, saved) : json(res, 404, '未找到工艺对照记录')
  }
  if (!id && req.method === 'GET') {
    const before = url.searchParams.get('before')
    if (before && !reviewID.test(before)) throw new RequestError(400, '工艺对照分页参数无效')
    const { rows } = await pool.query(`SELECT ${processComparisonSummary}, left(demand, 120) AS excerpt
      FROM customer_process_comparisons WHERE scope=$1 AND ${visibleComparison('$2')}
      AND ($3::uuid IS NULL OR (created_at,id) < (SELECT created_at,id FROM customer_process_comparisons
        WHERE scope=$1 AND id=$3 AND ${visibleComparison('$2')}))
      ORDER BY created_at DESC, id DESC LIMIT 21`,
    [principal.scope, principal.libraries.map(library => library.id), before])
    return json(res, 200, { records: rows.slice(0, 20), more: rows.length > 20 })
  }
  return json(res, 405, '不支持此操作')
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost')
    if (url.pathname === '/health' && req.method === 'GET') {
      await pool.query('SELECT 1')
      return json(res, 200, { ready: true })
    }
    if (!url.pathname.startsWith(archivePath)) return json(res, 404, '接口不存在')
    const route = url.pathname.slice(archivePath.length)
    const principal = await authorize(req)
    const reviewRoute = /^\/technical-reviews(?:\/([0-9a-f-]+)(\/agent|\/workbook|\/historical-measurements)?)?$/.exec(route)
    if (reviewRoute && (!reviewRoute[1] || reviewID.test(reviewRoute[1]))) {
      if (!reviewRoute[2]) return await technicalReviewHistory(req, res, principal, url, reviewRoute[1])
      if (reviewRoute[2] === '/agent') {
        if (req.method !== 'POST') return json(res, 405, '不支持此操作')
        const key = principal.scope + ':' + reviewRoute[1]
        const job = runningReviews.get(key) ?? saveAgentReview(principal, reviewRoute[1]).finally(() => runningReviews.delete(key))
        runningReviews.set(key, job)
        return json(res, 200, await job)
      }
      if (reviewRoute[2] === '/historical-measurements') {
        if (req.method === 'POST') return json(res, 200, await readReviewHistoricalMeasurements(principal, reviewRoute[1]))
        return json(res, 405, '不支持此操作')
      }
      if (req.method === 'GET' || req.method === 'POST') return await technicalReviewWorkbook(req, res, principal, reviewRoute[1])
      return json(res, 405, '不支持此操作')
    }
    const comparisonRoute = /^\/process-comparisons(?:\/([0-9a-f-]+))?$/.exec(route)
    if (comparisonRoute && (!comparisonRoute[1] || reviewID.test(comparisonRoute[1]))) {
      return await processComparisonHistory(req, res, principal, url, comparisonRoute[1])
    }
    requireArchiveLibraries(principal.libraries)
    if (route === '' && req.method === 'GET') return json(res, 200, await state(principal.scope))
    if (route === '/refresh' && req.method === 'POST') {
      await startJob(principal)
      return json(res, 202, null)
    }
    if (route === '/overview' && req.method === 'POST') {
      const body = await readBody(req)
      if (typeof body?.customer !== 'string' || typeof body?.snapshotId !== 'string' || !body.customer || !body.snapshotId) {
        throw new RequestError(400, '缺少客户或档案版本')
      }
      return json(res, 200, await customerOverview(principal, body.customer, body.snapshotId))
    }
    if (route === '/trends' && req.method === 'GET') return json(res, 200, await trendPublication(principal))
    if (route === '/trends/refresh' && req.method === 'POST') {
      await startJob(principal, 'trends')
      return json(res, 202, null)
    }
    if (route === '/research' && req.method === 'GET') return json(res, 200, await state(publicationKey(principal.scope, 'research')))
    if (route === '/research/refresh' && req.method === 'POST') {
      await startJob(principal, 'research')
      return json(res, 202, null)
    }
    if (route === '/research-v2' && req.method === 'GET') {
      return json(res, 200, { ...await state(jobKey(principal, 'research-v2')), analysisScope: 'all' })
    }
    if (route === '/research-v2/refresh' && req.method === 'POST') {
      await startJob(principal, 'research-v2')
      return json(res, 202, null)
    }
    if (route === '/brief') {
      const key = url.searchParams.get('customer')
      if (!key) return json(res, 400, '缺少客户标识')
      if (req.method === 'GET') {
        const { rows } = await pool.query('SELECT data FROM customer_archive_briefs WHERE scope=$1 AND customer_key=$2', [principal.scope, key])
        const saved = rows[0]?.data as SavedCustomerBrief | undefined
        if (saved) {
          const accessible = new Set(principal.libraries.map(library => library.id))
          saved.references = saved.references.map(reference => 'item' in reference &&
            !accessible.has(reference.item.knowledge_base_id || '') ? { item: {} } : reference)
          for (const section of Object.values(saved.brief)) {
            section.source_ids = section.source_ids.filter(id => {
              const reference = saved.references[id - 1]
              return reference && (!('item' in reference) || reference.item.knowledge_id)
            })
          }
          if (!saved.brief.technical.source_ids.length) saved.brief.technical.text = ''
        }
        return json(res, 200, saved ?? null)
      }
      if (req.method === 'POST') return json(res, 200, await saveBrief(principal.scope, key, await readBody(req)))
    }
    const file = /^(\/research-v2)?\/source\/([0-9a-f]{64})$/.exec(route)
    if (file && req.method === 'GET') {
      if (file[1]) {
        const { snapshot } = await state(jobKey(principal, 'research-v2'))
        if (!(snapshot as ResearchDashboardSnapshot | null)?.files.some(item => item.digest === file[2])) {
          return json(res, 404, '未找到当前研发分析使用的原表版本')
        }
      }
      const { rows } = await pool.query('SELECT content FROM customer_archive_workbooks WHERE scope=$1 AND digest=$2', [principal.scope, file[2]])
      if (!rows.length) return json(res, 404, '未找到保存的原表版本')
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, no-store' })
      return res.end(rows[0].content)
    }
    return json(res, 404, '接口不存在')
  } catch (error) {
    if (error instanceof RequestError) return json(res, error.status, error.message)
    console.error('Customer archive request:', (error as Error).message)
    return json(res, 502, '客户档案后台暂不可用，请重试')
  }
}).listen(port, '127.0.0.1', () => console.log(`Customer archive listening on 127.0.0.1:${port}`))
