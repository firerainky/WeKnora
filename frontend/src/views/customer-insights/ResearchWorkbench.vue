<script setup lang="ts">
import { useInsightPage } from '@/router/insightRoutes'
import { computed, ref, watch } from 'vue'
import type { ResearchDashboardSnapshot, ResearchDashboardTopic, ResearchDashboardFinding } from './researchDashboard'

const insightPage = useInsightPage()
const props = defineProps<{
  snapshot: ResearchDashboardSnapshot
  topics: ResearchDashboardTopic[]
  recommendations: ResearchDashboardFinding[]
  collaborations: ResearchDashboardFinding[]
  brief: ResearchDashboardFinding[]
}>()
const details = (section: string, id?: string) => ({ name: insightPage('customerResearchDashboardDetail'), params: { section, id } })
const search = ref('')
const tab = ref('全部课题')
const cell = ref('')
const selected = ref('')
const pending = computed(() => props.snapshot.findingsVersion === 3 ? props.topics.filter(t => !t.assessment).length : 0)
const cited = computed(() => new Set(props.snapshot.evidence.flatMap(e =>
  e.kind === 'row' || !e.reference.knowledge_id ? [] : [e.reference.knowledge_id])).size)
const statuses = ['存在差距', '待评估', '已有验证']
const groups = ['单客户', '多客户']
const status = (t: ResearchDashboardTopic) => t.assessment?.status || '待评估'
const cohort = (t: ResearchDashboardTopic) => groups[Number(t.customers > 1)]
const filterKey = (t: ResearchDashboardTopic) => status(t) + cohort(t)
const collabs = (t: ResearchDashboardTopic) => props.collaborations.filter(f => f.plan?.topicId === t.id)
const plan = (t: ResearchDashboardTopic) => props.recommendations.find(f => f.plan?.topicId === t.id)
const filters: Record<string, (t: ResearchDashboardTopic) => boolean> = {
  全部课题: () => true,
  验证建议: t => !!plan(t),
  前沿信号: t => !!t.assessment?.frontier,
  产学研合作: t => !!collabs(t).length,
}
const matrix = computed(() => {
  const counts = new Map<string, number>()
  for (const t of props.topics) counts.set(filterKey(t), (counts.get(filterKey(t)) ?? 0) + 1)
  return counts
})
function toggleCell(key: string) {
  cell.value = cell.value === key ? '' : key
  tab.value = '全部课题'
  search.value = ''
}
const visible = computed(() => props.topics.filter(t => filters[tab.value](t) && (!cell.value || cell.value === filterKey(t)) &&
  [t.label, t.assessment?.reason, plan(t)?.title, ...t.metrics.map(m => m.label), ...collabs(t).map(c => c.title)]
    .join(' ').toLowerCase().includes(search.value.trim().toLowerCase())))
const current = computed(() => visible.value.find(t => t.id === selected.value) ?? visible.value[0])
const action = computed(() => current.value && plan(current.value))
const proof = computed(() => {
  const t = current.value
  const ids = new Set(t?.assessment?.evidenceIds ?? t?.evidenceIds)
  return props.snapshot.evidence.filter(e => ids.has(e.id))
})
watch(() => props.snapshot.id, () => {
  cell.value = selected.value = search.value = ''
  tab.value = '全部课题'
})
</script>

<template>
  <div class="overview">
    <section class="summary">
      <header><strong>研发研判</strong><RouterLink v-if="brief.length" :to="details('brief')">完整简报与依据 ↗</RouterLink></header>
      <h2>{{ brief[0]?.title || topics[0]?.label || '尚未提取到技术课题' }}</h2>
      <p>{{ brief[0]?.summary || topics[0]?.assessment?.reason || '本次资料没有形成可引用的综合判断。' }}</p>
      <footer>
        <span><b>{{ topics.length }}</b> 研发课题</span>
        <span><b>{{ recommendations.length }}</b> 验证建议</span>
        <span><b>{{ collaborations.length }}</b> 合作机会</span>
      </footer>
    </section>
    <section class="ucip-panel matrix">
      <header><strong>能力与客户覆盖</strong><button v-if="cell" @click="toggleCell(cell)">清除筛选 ×</button></header>
      <div class="grid">
        <span></span><span v-for="g in groups" :key="g">{{ g }}</span>
        <template v-for="s in statuses" :key="s">
          <span>{{ s }}</span>
          <button v-for="g in groups" :key="g" :data-state="s" :disabled="!matrix.get(s + g)"
            :aria-pressed="cell === s + g" :aria-label="s + ' · ' + g + ' · ' + (matrix.get(s + g) || 0) + ' 项'"
            @click="toggleCell(s + g)">{{ matrix.get(s + g) || 0 }}</button>
        </template>
      </div>
      <small>按课题计数 · 缺少可比证据时保留待评估</small>
    </section>
  </div>
  <div v-if="snapshot.findingsVersion === 3" class="review">
    <span>引用已核验 {{ topics.length - pending }} / {{ topics.length }} 项 · 引用 {{ cited }} 份知识库文档</span>
    <span v-if="pending">{{ pending }} 项研判未通过引用校验，保留客户原文供复核。</span>
  </div>
  <section class="ucip-panel desk">
    <header class="toolbar">
      <div class="tabs">
        <button v-for="(match, name) in filters" :key="name" :aria-pressed="tab === name" @click="tab = String(name); cell = ''">
          {{ name }} <small>{{ topics.filter(match).length }}</small>
        </button>
      </div>
      <input v-model="search" type="search" aria-label="搜索研发课题" placeholder="课题、指标或合作方" />
    </header>
    <button v-if="cell" class="chip" @click="toggleCell(cell)">{{ cell }} ×</button>
    <div v-if="current" class="split">
      <div class="list">
        <div class="row labels"><span>研发课题</span><span>客户</span><span>能力评估</span></div>
        <button v-for="t in visible" :key="t.id" class="row" :aria-pressed="current.id === t.id" @click="selected = t.id">
          <span><strong>{{ t.label }}</strong><small>{{ t.metrics.length }} 项指标 {{ t.assessment?.frontier ? ' · 前沿信号' : '' }}</small></span>
          <span>{{ t.customers }} 家</span><span class="badge" :data-state="status(t)">{{ status(t) }}</span>
        </button>
      </div>
      <article :key="current.id">
        <header><h2>{{ current.label }}</h2><RouterLink :to="details('topic', current.id)">全部依据 ↗</RouterLink></header>
        <p>{{ current.assessment?.reason || (snapshot.findingsVersion === 3 ? '研判依据待核，暂不判断能力差距。请查看下方客户原文。' : '此版本未提供能力研判，可重新分析。') }}</p>
        <template v-if="current.assessment?.comparison">
          <h3>能力对照 · {{ status(current) }}</h3>
          <div class="pair">
            <blockquote><small>客户要求原文</small>{{ current.assessment.comparison.target }}</blockquote>
            <blockquote><small>工艺实测原文</small>{{ current.assessment.comparison.measured }}</blockquote>
          </div>
          <p>{{ current.assessment.comparison.conditions }}</p>
        </template>
        <small v-if="current.assessment && !proof.some(e => e.kind === 'capability')">本项未引用可核验的工艺能力记录。涉及设备能力的描述仍需核实。</small>
        <h3>客户要求</h3>
        <p v-if="!current.metrics.length">原文未明确技术指标。</p>
        <RouterLink v-for="m in current.metrics" :key="m.id" class="metric" :to="details('metric', m.id)">
          <strong>{{ m.label }}</strong><span>{{ m.targets?.map(v => v.label).join(' / ') }}</span><span>{{ m.customers }} 家 ›</span>
        </RouterLink>
        <template v-if="action?.plan">
          <h3>建议验证</h3>
          <RouterLink :to="details('recommendation', action.id)">{{ action.title }} ↗</RouterLink>
          <p>{{ action.plan.action }}</p><p>拟交付 · {{ action.plan.deliverable }}</p>
          <small>{{ action.plan.constraint }}</small>
        </template>
        <template v-if="collabs(current).length">
          <h3>产学研合作</h3>
          <RouterLink v-for="c in collabs(current)" :key="c.id" class="partner" :to="details('collaboration', c.id)">{{ c.title }} · {{ c.summary }} ↗</RouterLink>
        </template>
        <h3>{{ current.assessment ? '研判依据' : '客户原文' }}</h3>
        <blockquote v-for="e in proof" :key="e.id">
          <small>{{ e.kind === 'row' ? e.source.company : [e.kind === 'meeting' ? '专家会议' : '工艺能力', e.reference.knowledge_title || e.reference.knowledge_filename].filter(Boolean).join(' · ') }}</small>{{ e.quote }}
        </blockquote>
      </article>
    </div>
    <p v-else class="none">没有符合条件的课题。<button v-if="topics.length" @click="toggleCell('')">查看全部</button></p>
  </section>
</template>

<style scoped>
h2,h3,p,blockquote { margin: 0; }
button,input { font: inherit; color: inherit; border: 0; background: transparent; }
button,a { cursor: pointer; }
a,button:hover { color: var(--teal); }
a { text-decoration: none; font-weight: 600; }
a:hover { text-decoration: underline; }
.overview,.split { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(310px, 1fr); gap: 16px; }
.summary,.matrix,article { padding: clamp(18px,2vw,28px); min-width: 0; overflow-wrap: anywhere; }
.summary { display: flex; flex-direction: column; background: var(--ucip-cover-background); color: white; border-radius: 16px; }
.summary a,.summary header { color: #bce9dc; }
header,footer,.tabs { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
header { font-size: 14px; }
.summary h2 { margin: 20px 0 8px; font-size: clamp(21px,2vw,28px); }
.summary p { color: #e3f2ec; margin-bottom: 18px; }
p,blockquote,.partner { line-height: 1.75; font-size: 14px; }
footer { margin-top: auto; justify-content: start; gap: 8px 26px; color: #c5dfd8; font-size: 13px; }
footer b { color: white; font-size: 23px; margin-right: 4px; }
.pair { display: grid; gap: 8px; grid-template-columns: repeat(auto-fit,minmax(min(100%,180px),1fr)); }
.grid { display: grid; grid-template-columns: auto 1fr 1fr; align-items: center; text-align: center; gap: 5px; margin: 12px 0; font-size: 13px; }
.grid button,.badge,.chip { background: var(--ucip-paper); border-radius: 6px; padding: 5px 8px; }
.grid button { font-size: 16px; font-weight: bold; }
[data-state="存在差距"]:not(:disabled) { color: light-dark(#964528,#ffc29e); background: light-dark(#fceade,#593626); }
[data-state="已有验证"]:not(:disabled),.chip { color: var(--teal); background: var(--ucip-tint); }
.grid button:disabled { opacity: .55; cursor: default; }
.grid button[aria-pressed=true],.grid button:enabled:hover { outline: 2px solid var(--teal); }
small,.labels { color: var(--muted); font-size: 12px; }
.review { display: flex; gap: 6px 20px; flex-wrap: wrap; color: var(--muted); font-size: 13px; }
.desk { min-width: 0; overflow: hidden; }
.toolbar { padding: 14px 18px; }
.tabs button { padding: 8px; border-bottom: 2px solid transparent; }
.tabs button[aria-pressed=true] { border-color: var(--teal); color: var(--teal); font-weight: 700; }
input { max-width: 100%; border: 1px solid var(--border); border-radius: 8px; padding: 8px 12px; }
.chip { margin: 0 18px 12px; }
.split { grid-template-columns: minmax(300px, .9fr) minmax(0,1.3fr); gap: 0; border-top: 1px solid var(--border); }
.list { max-height: 74vh; overflow: auto; border-right: 1px solid var(--border); }
.row,.metric { display: grid; grid-template-columns: minmax(0,1fr) 52px 76px; gap: 8px; align-items: center; width: 100%; text-align: left; padding: 14px 18px; box-sizing: border-box; overflow-wrap: anywhere; border-bottom: 1px solid var(--border); }
.labels { position: sticky; top: 0; background: var(--ucip-paper); }
.row small,blockquote small,.partner { display: block; margin: 4px 0; }
.row[aria-pressed=true] { background: var(--ucip-tint); box-shadow: inset 3px 0 var(--teal); }
.badge { text-align: center; font-size: 12px; }
article { max-height: 74vh; overflow: auto; box-sizing: border-box; }
article h2 { font-size: 21px; }
article p { margin: 8px 0; }
h3 { margin: 22px 0 8px; font-size: 14px; }
.metric { padding: 9px 0; grid-template-columns: 25% 1fr auto; font-size: 13px; font-weight: 400; }
blockquote { margin-top: 8px; padding: 8px 14px; border-left: 3px solid var(--teal); background: var(--ucip-paper); }
.none { padding: 26px; }
@container ucip (max-width: 810px) {
  .overview,.split { grid-template-columns: minmax(0,1fr); }
  .list { max-height: 32vh; border-bottom: 1px solid var(--border); }
  article { max-height: none; }
  .row { padding: 10px; }
  .tabs { gap: 2px; }
}
</style>
