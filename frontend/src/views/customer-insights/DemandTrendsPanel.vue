<script setup lang="ts">
import { useInsightPage } from '@/router/insightRoutes'
import { applyTrendReview } from './trendReview'
import TrendEvidence from './TrendEvidence.vue'
import { computed, ref, watch } from 'vue'
import { countLayer, customers, directions, inLayer, layerRows, layers, type Layer } from './demandLayers'
import {
  trendDimensions,
  pendingReview,
  type TrendDemand,
  type TrendDimension,
  type TrendFilter,
  type TrendState,
  type TrendSource,
} from './demandTrends'

const insightPage = useInsightPage()
const props = defineProps<{
  state: TrendState
  loading: boolean
  starting: boolean
  error: string
  leadCount: number | null
  preview?: boolean
}>()
const emit = defineEmits<{ start: []; source: [source: TrendSource] }>()
const snapshot = computed(() => {
  const s = props.state.snapshot
  return s?.automatic ? applyTrendReview(s) : s
})
function comparison(d: TrendDemand) {
  return d.comparisonId ? snapshot.value?.demands.find((x) => x.id === d.comparisonId) : undefined
}
const source = ref<TrendFilter>('all')
const month = ref('')
const layer = ref<Layer>('technical')
const dimension = ref<TrendDimension>('processes')
const selected = ref('')
const query = ref('')
const limit = ref(10)
const all = computed(() => (snapshot.value ? layerRows(snapshot.value) : []))
const scoped = computed(() =>
  all.value.filter((x) => source.value === 'all' || x.item.source.kind === source.value),
)
const months = computed(() =>
  [
    ...new Set(
      [
        ...(snapshot.value?.coverage || []).map((x) => x.month),
        ...all.value.map((x) => x.item.source.date.slice(0, 7)),
      ].filter(Boolean),
    ),
  ].sort(),
)
const period = (m: string) => scoped.value.filter((x) => !m || x.item.source.date.startsWith(m))
const tabs = computed(() => layers.map((l) => ({ ...l, rows: inLayer(period(month.value), l.key) })))
const active = computed(() => tabs.value.find((t) => t.key === layer.value)!)
const history = computed(() =>
  months.value.map((m) => {
    const coverage = snapshot.value?.coverage?.find((c) => c.month === m)
    const missing =
      coverage && (source.value === 'all' ? coverage.report + coverage.lead : coverage[source.value]) === 0
    return { m, count: missing ? null : countLayer(inLayer(period(m), layer.value)) }
  }),
)
const max = computed(() => Math.max(1, ...history.value.map((x) => x.count || 0)))
const rank = computed(() => directions(active.value.rows, dimension.value))
const filtered = computed(() => {
  const rows = rank.value.find((x) => x.label === selected.value)?.rows ?? active.value.rows
  const q = query.value.trim().toLowerCase()
  return rows
    .filter((r) =>
      [
        r.customer,
        ...Object.values(r.item.parties ?? {}),
        r.item.title,
        r.item.quote,
        ...(r.item.report
          ? [
              r.item.report.model,
              r.item.report.application,
              ...r.item.report.requirements,
              ...r.item.report.validation,
              ...r.item.report.commercial,
              ...r.item.report.context,
              ...(r.item.report.followUp ?? []),
            ]
          : []),
      ].some((t) => t.toLowerCase().includes(q)),
    )
    .sort((a, b) => b.item.source.date.localeCompare(a.item.source.date))
})
const unresolvedCount = computed(() =>
  countLayer(filtered.value.filter((r) => !r.customerId && !r.attribution)),
)
const groups = computed(() => {
  const map = new Map<string, typeof filtered.value>()
  for (const r of filtered.value) {
    const id = r.demandId
    if (!map.has(id)) map.set(id, [])
    map.get(id)!.push(r)
  }
  return [...map.values()]
})
const reviewOpen = ref(false)
const pending = computed(() => snapshot.value?.demands.filter(pendingReview) ?? [])
const showAutomatic = ref(false)
function toggleReview(automatic: boolean) {
  reviewOpen.value = !reviewOpen.value || showAutomatic.value !== automatic
  showAutomatic.value = automatic
}
const countedIn = computed(() => {
  const result = new Map<string, string>()
  for (const key of ['market', 'technical'] as const) {
    for (const row of inLayer(all.value, key)) {
      if (!row.customerId && !row.attribution)
        result.set(row.demandId, key === 'market' ? '已计入市场关注' : '已计入技术需求')
    }
  }
  return result
})
const reviewLabels: Record<string, string> = {
  主体不明: '无法确定由哪家机构提出需求',
  代询: '代为咨询，尚未确认最终客户',
  买方未具名: '另有采购方，原文未写明机构名称',
  归属冲突: '来源对客户归属的描述不一致',
}
const auditRows = computed(() =>
  showAutomatic.value
    ? (snapshot.value?.automatic ?? [])
    : pending.value.map((demand) => ({
        demand,
        action: demand.customerId ? '事项关联' : demand.reviewReason === '买方未具名' ? '实际采购方' : '客户主体',
        reason: reviewLabels[demand.reviewReason ?? ''] || demand.reviewReason || '证据不足，需核对原文',
      })),
)
const auditGroups = computed(() =>
  [...new Set(auditRows.value.map((x) => x.reason))].map((reason) => ({
    reason,
    entries: auditRows.value.filter((x) => x.reason === reason),
  })),
)
const sourceLabel = (s: TrendSource) =>
  (s.kind === 'lead' ? '展会线索' : '营业报告') + ' · ' + s.sheet + ' 第 ' + s.row + ' 行'
watch([source, snapshot], () => {
  month.value = ''
  reviewOpen.value = false
  showAutomatic.value = false
})
watch([layer, source, month, snapshot], () => {
  query.value = ''
  dimension.value = layer.value === 'purchase' ? 'products' : 'processes'
})
watch([layer, source, month, snapshot, dimension], () => {
  selected.value = ''
})
watch(filtered, () => {
  limit.value = 10
})
</script>

<template>
  <section class="trends">
    <header class="line">
      <div>
        <h2>需求分析</h2>
        <small v-if="snapshot">展会线索 {{ snapshot.leadRows }} 条　营业报告 {{ snapshot.reportRows }} 条</small>
        <button
          v-if="pending.length"
          class="review"
          :aria-expanded="reviewOpen && !showAutomatic"
          @click="toggleReview(false)"
        >
          待核 {{ pending.length }} 项 {{ reviewOpen && !showAutomatic ? '−' : '+' }}
        </button>
        <button
          v-if="snapshot?.automatic?.length"
          class="review"
          :aria-expanded="reviewOpen && showAutomatic"
          @click="toggleReview(true)"
        >
          自动处理 {{ snapshot.automatic.length }} 项 {{ reviewOpen && showAutomatic ? '−' : '+' }}
        </button>
      </div>
      <div class="tools">
        <template v-if="snapshot">
          <select v-model="source" aria-label="资料来源">
            <option value="all">全部来源</option>
            <option value="lead">展会线索</option>
            <option value="report">营业报告</option>
          </select>
          <select v-model="month" aria-label="统计月份">
            <option value="">全部月份</option>
            <option v-for="m in months" :key="m">{{ m }}</option>
          </select>
        </template>
        <button
          v-if="!preview"
          class="action"
          :disabled="starting || loading || state.job?.state === 'running'"
          @click="emit('start')"
        >
          {{ snapshot ? '重新分析' : '开始分析' }}
        </button>
      </div>
    </header>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="state.job?.state === 'running'" role="status">
      正在分析 {{ state.job.done }} / {{ state.job.total }}
    </p>
    <p v-else-if="state.job?.state === 'failed'" role="alert">{{ state.job.error }}</p>
    <p v-else-if="!snapshot">{{ loading ? '正在读取资料…' : '生成分析后可查看客户关注、技术需求和采购项目。' }}</p>
    <template v-if="snapshot">
      <section v-if="reviewOpen" class="box reviewList">
        <div class="line">
          <h3>{{ showAutomatic ? '自动处理记录' : '待核事项' }} <small>全部来源 · 全部月份</small></h3>
          <button class="link" @click="reviewOpen = false">收起</button>
        </div>
        <details v-for="group in auditGroups" :key="group.reason" class="audit-group">
          <summary>
            <b>{{ group.entries[0].action }}</b
            >　{{ group.reason }} · {{ group.entries.length }} 项
          </summary>
          <details v-for="{ demand: d } in group.entries" :key="d.id">
            <summary>
              {{ d.customer || d.observations[0]?.source.company || '客户不详' }} · {{ d.observations[0]?.title }}
              <small v-if="!showAutomatic"> · {{ countedIn.get(d.id) || '暂未计入' }}</small>
            </summary>
            <article v-for="o in d.observations" :key="o.id">
              <TrendEvidence
                :item="o"
                :attribution="d.attribution"
                :preview="preview"
                @source="emit('source', $event)"
              />
            </article>
            <template v-if="!showAutomatic && comparison(d)">
              <b>请核对是否与以下事项属于同一项目</b>
              <article v-for="other in comparison(d)?.observations" :key="other.id">
                <b>{{ other.title }}</b>
                <TrendEvidence :item="other" :preview="preview" @source="emit('source', $event)" />
              </article>
            </template>
          </details>
        </details>
      </section>
      <div class="box">
        <div class="tabs">
          <button v-for="t in tabs" :key="t.key" :title="t.hint" :aria-pressed="t.key === layer" @click="layer = t.key">
            <span>{{ t.label }}</span>
            <strong>{{ countLayer(t.rows) }}<small> 项</small></strong>
            <small>涉及 {{ customers(t.rows) }} 家客户</small>
          </button>
        </div>
        <div class="graphs">
          <div class="plot">
            <div class="line">
              <h3>每月涉及事项</h3>
              <small>{{ history[0]?.m }} — {{ history.at(-1)?.m }}</small>
            </div>
            <div class="bars">
              <button
                v-for="x in history"
                :key="x.m"
                :disabled="x.count === null"
                :aria-label="x.m + ' ' + (x.count === null ? '无来源资料' : x.count + ' 项')"
                :aria-pressed="month === x.m"
                :class="{ dim: month && month !== x.m }"
                @click="month = month === x.m ? '' : x.m"
              >
                <b>{{ x.count ?? '—' }}</b
                ><i :style="{ height: ((x.count || 0) * 104) / max + 'px' }" /><small>{{
                  x.m.slice(5) === '01' ? x.m.slice(2, 4) + '年1月' : Number(x.m.slice(5)) + '月'
                }}</small>
              </button>
            </div>
          </div>
          <div class="plot">
            <div class="line">
              <h3>
                关注方向 <small>项</small>
              </h3>
              <select v-model="dimension" aria-label="方向维度">
                <option v-for="d in trendDimensions" :key="d.key" :value="d.key">{{ d.title }}</option>
              </select>
            </div>
            <div class="ranking">
              <button
                class="rank"
                v-for="g in rank"
                :key="g.label"
                :aria-pressed="selected === g.label"
                @click="selected = selected === g.label ? '' : g.label"
              >
                <span :title="g.label">{{ g.label }}</span
                ><em><i :style="{ width: (g.count * 100) / rank[0].count + '%' }" /></em><b>{{ g.count }}</b>
              </button>
            </div>
            <p v-if="!rank.length">暂无可归类的方向</p>
          </div>
        </div>
      </div>
      <section class="box list">
        <div class="line">
          <h3>
            {{ active.label }}
            <small>
              {{ groups.length }} 项
              · 已识别 {{ customers(filtered) }} 家客户
              <template v-if="unresolvedCount"> · {{ unresolvedCount }} 项归属待核</template>
            </small>
          </h3>
          <div class="tools">
            <button v-if="selected" class="clear" @click="selected = ''">{{ selected }} ×</button
            ><input
              v-model="query"
              type="search"
              placeholder="客户、联系人或需求"
              aria-label="搜索客户、联系人或需求"
            />
          </div>
        </div>
        <div class="grid labels">
          <span>客户</span><span>最近事项</span><span>判断依据</span><span>记录日期</span>
        </div>
        <p v-if="!groups.length">
          {{
            history.some((x) => x.m === month && x.count === null) ? '当月没有该来源的资料' : '没有符合条件的记录'
          }}
        </p>
        <details v-for="rows in groups.slice(0, limit)" :key="layer + rows[0].demandId + month + source">
          <summary class="grid">
            <strong
              >{{ rows[0].customer }}
              <small v-if="!rows[0].customerId">{{ rows[0].attribution || '归属待核' }}</small></strong
            ><span
              >{{ rows[0].item.title }} <small v-if="rows.length > 1">等 {{ rows.length }} 条</small></span
            ><span class="tag">{{
              layer === 'purchase'
                ? rows[0].purchase
                : { T0: '无任务', T1: '初步关注', T2: '具体任务', T3: '可核对目标' }[rows[0].technical.grade]
            }}</span
            ><small>{{ rows[0].item.source.date || '日期不详' }}</small>
          </summary>
          <router-link v-if="!preview && state.reviews?.[rows[0].demandId]" class="link"
            :to="{ name: insightPage('customerInsightTechnicalReview'), query: { review: state.reviews[rows[0].demandId] } }">
            查看评估
          </router-link>
          <router-link v-else-if="!preview && layer === 'technical' && rows[0].customerId && snapshot"
            class="link" :to="{ name: insightPage('customerInsightTechnicalReview'), query: { snapshot: snapshot.id, demand: rows[0].demandId } }">
            核对需求并发起评估
          </router-link>
          <article v-for="r in rows" :key="r.item.id">
            <b>{{ r.item.title }}</b> ·
            {{ layer === 'purchase' ? r.purchase : r.technical.grade + ' ' + r.technical.reason }}
            <TrendEvidence
              :item="r.item"
              :attribution="r.attribution"
              :preview="preview"
              @source="emit('source', $event)"
            />
          </article>
        </details>
        <button v-if="limit < groups.length" class="link more" @click="limit += 20">查看更多</button>
      </section>
      <details class="note">
        <summary>
          统计口径与资料覆盖 · {{ new Date(snapshot.publishedAt).toLocaleDateString('zh-CN') }} 更新
        </summary>
        <p>
          各栏按所选时段内的需求事项去重。月图按当月记录分级，同一事项跨月跟进可在多个月出现。归属待核的事项仍可计入市场关注或技术需求。联合登记、代询和仅有登记线索的事项不增加客户数。另有买方时不把采购计给需求单位。关联待核的事项暂不计入。技术与采购可重叠，各栏、各月不可相加。月份按活动日期，横线表示无来源资料。
        </p>
        <p>
          展会按线索识别，营业报告按完整记录分析，指标、验证和商务进展归入对应设备需求。市场动态单列在自动处理记录中。仅有方向的事项计入市场关注，有具体任务或验收目标计入技术需求。采购单独核对预算落实、明确采购计划、实质谈判或正式招标与下单依据。未识别不代表没有需求。
        </p>
        <p>
          全部资料中 {{ pending.length }} 项待核，{{ snapshot.skippedSources?.length || 0 }}
          条资料待处理。
        </p>
        <template v-if="!preview"
          ><button v-for="s in snapshot.skippedSources" :key="s.id" class="link" @click="emit('source', s)">
            {{ sourceLabel(s) }}
          </button></template
        >
      </details>
    </template>
  </section>
</template>
<style scoped>
.review {
  margin-left: 12px;
}
.reviewList {
  padding: 16px 24px;
  max-height: 350px;
  overflow: auto;
}
.audit-group > details {
  margin-left: 22px;
}
.audit-group b {
  color: var(--teal);
}
.reviewList summary {
  padding: 8px 0;
}
.ranking {
  max-height: 157px;
  overflow: auto;
}
.trends {
  display: grid;
  gap: 16px;
  min-width: 0;
  font-size: 14px;
  color: var(--ink);
  line-height: 1.55;
}
.trends .reviewList {
  overflow: auto;
}
.trends .review {
  font-size: 13px;
  color: var(--teal);
}
.trends * {
  box-sizing: border-box;
  min-width: 0;
}
h2,
h3,
p {
  margin: 0;
}
h2 {
  font-size: 23px;
}
h3 {
  font-size: 16px;
}
h3 small {
  margin-left: 6px;
}
small,
.labels,
.note {
  color: var(--muted);
  font-size: 13px;
  font-weight: 400;
}
button,
select,
input {
  font: inherit;
  color: inherit;
  background: none;
  border: 0;
  padding: 0;
}
button,
summary,
select {
  cursor: pointer;
}
button:disabled {
  cursor: default;
  opacity: 0.55;
}
.line,
.tools {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.line {
  justify-content: space-between;
}
select,
input,
.action,
.clear {
  border: 1px solid var(--ucip-line);
  background: var(--surface);
  border-radius: 8px;
  padding: 7px 11px;
  font-size: 13px;
}
.action,
.clear,
.link {
  color: var(--teal);
  font-weight: 600;
}
.clear {
  background: var(--ucip-tint);
}
.box {
  border: 1px solid var(--ucip-line);
  background: var(--surface);
  border-radius: 16px;
  overflow: hidden;
  box-shadow: var(--ucip-shadow);
}
.tabs,
.graphs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
}
.tabs {
  border-bottom: 1px solid var(--ucip-line);
}
.tabs button {
  display: grid;
  text-align: left;
  padding: 20px 26px;
  gap: 3px;
  border-bottom: 3px solid transparent;
}
.tabs button + button,
.plot + .plot {
  border-left: 1px solid var(--ucip-line);
}
.tabs button:hover,
summary:hover,
.rank:hover {
  background: var(--ucip-paper);
}
.tabs button[aria-pressed='true'] {
  background: var(--ucip-tint);
  color: var(--teal);
  border-bottom-color: var(--teal);
}
.tabs span {
  font-size: 16px;
  font-weight: 600;
}
.tabs strong {
  font-size: 34px;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}
.graphs {
  grid-template-columns: 1.2fr 1fr;
}
.plot {
  padding: 18px 26px;
}
.plot .line {
  min-height: 32px;
  margin-bottom: 10px;
}
.plot select {
  padding: 4px 7px;
}
.bars {
  display: flex;
  overflow: auto;
  gap: 5px;
  background: repeating-linear-gradient(to top, transparent 0 36px, var(--ucip-line) 36px 37px) 0 -29px;
}
.bars button {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: end;
  flex-direction: column;
  height: 158px;
  min-width: 39px;
  gap: 5px;
}
.bars i,
.rank i {
  display: block;
  background: light-dark(#38877b, #78c6b7);
  border-radius: 4px;
}
.bars i {
  width: 54%;
  max-width: 34px;
  min-height: 0;
}
.bars button:hover i,
.bars [aria-pressed='true'] i,
.rank[aria-pressed='true'] i {
  background: var(--teal);
}
.dim i {
  opacity: 0.32;
}
.rank {
  display: grid;
  grid-template-columns: minmax(80px, 38%) 1fr 24px;
  gap: 12px;
  align-items: center;
  width: 100%;
  height: 31px;
  text-align: left;
}
.rank span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rank b {
  text-align: right;
}
.rank em {
  background: var(--ucip-paper);
  border-radius: 5px;
}
.rank i {
  height: 8px;
}
.rank[aria-pressed='true'] {
  color: var(--teal);
  font-weight: 700;
}
.list > .line {
  padding: 16px 24px;
}
.grid {
  display: grid;
  grid-template-columns: 1fr 1.35fr 105px 95px 12px;
  align-items: center;
  gap: 14px;
  padding: 14px 24px;
  overflow-wrap: anywhere;
}
.labels {
  padding-block: 9px;
  background: var(--ucip-paper);
}
.list details + details {
  border-top: 1px solid var(--ucip-line);
}
summary.grid {
  list-style: none;
}
summary.grid::-webkit-details-marker {
  display: none;
}
summary.grid::after {
  content: '';
  width: 7px;
  height: 7px;
  border-right: 1.5px solid var(--muted);
  border-bottom: 1.5px solid var(--muted);
  transform: rotate(45deg);
}
details[open] > summary.grid::after {
  transform: rotate(225deg);
}
.tag {
  background: var(--ucip-tint);
  color: var(--teal);
  border-radius: 5px;
  width: fit-content;
  padding: 3px 8px;
  font-size: 12px;
}
article {
  padding: 16px 24px;
  background: var(--ucip-paper);
  border-top: 1px solid var(--ucip-line);
  overflow-wrap: anywhere;
}
article p,
.note p {
  white-space: pre-wrap;
  margin: 7px 0;
}
.link {
  font-size: 13px;
}
.more {
  display: block;
  margin: 16px auto;
}
@container ucip (max-width:850px) {
  .graphs {
    grid-template-columns: 1fr;
  }
  .plot + .plot {
    border: 0;
    border-top: 1px solid var(--ucip-line);
  }
  .tabs button,
  .plot,
  .grid,
  .list > .line {
    padding: 14px;
  }
  .tabs button > small {
    font-size: 11px;
  }
  .tabs span {
    font-size: 14px;
  }
  .grid {
    grid-template-columns: 1fr 100px 12px;
    gap: 6px;
  }
  .grid strong {
    grid-column: 1;
  }
  .grid > span:nth-child(2) {
    grid-column: 1;
    grid-row: 2;
  }
  .grid .tag {
    grid-row: 1;
    grid-column: 2;
  }
  .grid small {
    grid-column: 2;
  }
  .grid::after {
    grid-column: 3;
    grid-row: 1/3;
  }
  .labels {
    display: none;
  }
}
@container ucip (max-width:510px) {
  .tabs button {
    padding: 12px 4px;
    text-align: center;
  }
  .tabs span {
    font-size: 12px;
  }
  .tabs strong {
    font-size: 25px;
  }
  .tabs strong small {
    font-size: 11px;
  }
  .tools {
    gap: 5px;
  }
  .tools > * {
    padding: 6px;
    font-size: 12px;
    max-width: 100%;
  }
  .tools input {
    width: 152px;
  }
  .list h3 {
    font-size: 14px;
  }
  .bars button {
    min-width: 32px;
  }
  .bars small {
    font-size: 11px;
    white-space: nowrap;
  }
  .bars {
    gap: 2px;
  }
}
</style>
