<script setup lang="ts">
import { computed } from 'vue'
import { truncateMiddle } from '@/utils/citationMarkdown'
import type { Brief } from './customerBrief'

const props = defineProps<{
  brief?: Brief
  loading: boolean
  status?: string
  error: string
  citations: Array<{ name: string; sheet?: string; row?: number }>
  research?: boolean
  legacy?: boolean
}>()
const emit = defineEmits<{ source: [id: number] }>()

function citationTitle(id: number) {
  const source = props.citations[id - 1]
  if (!source) return '原文资料'
  return [source.name, source.sheet, source.row && `第 ${source.row} 行`].filter(Boolean).join(' · ')
}

const sections = computed(() => [
  { key: 'demand', label: props.research ? '客户提出了哪些技术要求' : '客户想解决什么', empty: '现有记录暂不足以归纳明确诉求。' },
  ...(!props.research ? [{
    key: 'follow_up' as const, label: '跟进到哪一步', empty: '本次检索未核实到可归入该需求的营业跟进。',
  }] : []),
  { key: 'technical', label: '现有技术能支持什么', empty: '当前知识库资料不足，暂无足够相关的证据支持技术判断。' },
  { key: 'next_step', label: '下一步先确认什么', empty: '本次简报暂无可展示的待确认项。' },
] as const)
</script>

<template>
  <p v-if="legacy" class="brief-status">旧版后端通过普通问答生成，生成过程保存在对话历史中。</p>
  <p v-if="loading" class="brief-status" role="status">{{ status || '已完成检索，正在整理证据和生成简报…' }}</p>
  <p v-else-if="error" class="brief-status" role="alert">{{ error }}<template v-if="research"> 可继续核对下方原文。</template></p>
  <section v-if="brief" class="brief" :aria-label="research ? '研发简报' : '客户简报'">
    <h3>{{ research ? '研发简报' : '客户简报' }}</h3>
    <div v-for="section in sections" :key="section.key" class="brief-section">
      <h4>{{ section.label }}</h4>
      <p>
        {{ brief[section.key].text || section.empty }}
        <button v-for="id in brief[section.key].source_ids" :key="id" type="button" class="citation citation-kb"
          :title="citationTitle(id)" :aria-label="`查看原文 ${citationTitle(id)}`" @click="emit('source', id)">
          <span class="citation-icon citation-icon--book" aria-hidden="true" />
          <span class="citation-text">{{ truncateMiddle(citations[id - 1]?.name || '原文资料') }}</span>
          <span v-if="citations[id - 1]?.row">· 第 {{ citations[id - 1].row }} 行</span>
        </button>
      </p>
    </div>
  </section>
</template>

<style scoped lang="less">
@import '../../components/css/chat-citations.less';
.brief { .chat-citation-pills(); }
.brief, .brief-status { margin: 16px 0 0; }
.brief { padding: 16px; border: 1px solid var(--border); border-radius: 12px; }
.brief h3 { margin: 0; font-size: 18px; }
.brief-section { margin-top: 12px; }
.brief-section h4 { margin: 0; font-size: 14px; }
.brief-section p { margin: 4px 0 0; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }
.brief-status { color: var(--muted); }
</style>
