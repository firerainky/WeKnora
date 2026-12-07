<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { post } from '@/utils/request'
import { archivePath, type CustomerOverview, type CustomerOverviewField } from './customerArchive'
import type { CustomerActivity } from './customerProfile'

const props = defineProps<{ customerKey: string; snapshotId: string; activities: CustomerActivity[]; rawProducts: string[] }>()
const emit = defineEmits<{ source: [activity: CustomerActivity] }>()
const auth = useAuthStore()
const overview = ref<CustomerOverview>()
const loading = ref(true)
const error = ref('')
const retry = ref(0)
const activities = computed(() => new Map(props.activities.map(activity => [activity.id, activity])))
const groupedFields = computed(() => (overview.value?.fields ?? []).map(field => {
  const groups = new Map<string, CustomerOverviewField['values']>()
  for (const item of field.values) {
    const category = item.category ?? ''
    const items = groups.get(category)
    if (items) items.push(item)
    else groups.set(category, [item])
  }
  return { ...field, groups: [...groups] }
}))

watch(() => [props.customerKey, props.snapshotId, auth.effectiveTenantId, auth.currentUserId, retry.value],
  async (_value, _previous, onCleanup) => {
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    loading.value = true
    error.value = ''
    overview.value = undefined
    try {
      const { data } = await post<{ data: CustomerOverview }>(`${archivePath}/overview`,
        { customer: props.customerKey, snapshotId: props.snapshotId },
        { timeout: 375_000, signal: controller.signal })
      if (!controller.signal.aborted) overview.value = data
    } catch (cause) {
      if (controller.signal.aborted) return
      const response = cause as { response?: { data?: { message?: string } }; message?: string } | undefined
      error.value = response?.response?.data?.message || response?.message || '暂时无法分析客户概览'
    } finally {
      if (!controller.signal.aborted) loading.value = false
    }
  }, { immediate: true })

function sourceLabel(id: string) {
  const activity = activities.value.get(id)
  const kind = activity?.kind === 'report' ? '营业报告' : '展会线索'
  return activity?.date ? `${kind} · ${activity.date}` : kind
}

function openSource(id: string) {
  const activity = activities.value.get(id)
  if (activity) emit('source', activity)
}
</script>

<template>
  <div v-if="loading" class="overview-message" role="status">正在分析客户概览…</div>
  <div v-else-if="error" class="overview-message" role="alert">
    {{ error }}
    <button class="overview-source" type="button" @click="retry++">重试分析</button>
  </div>
  <dl v-else class="overview-fields" aria-label="客户概览">
    <div v-for="field in groupedFields" :key="field.id">
      <dt>{{ field.label }}</dt>
      <dd v-if="!field.values.length" class="overview-unknown">待确认</dd>
      <dd v-else>
        <div v-for="[category, items] in field.groups" :key="category" class="overview-group">
          <div v-if="category" class="overview-category">{{ category }}</div>
          <ul :class="{ 'overview-subcategories': category }">
            <li v-for="item in items" :key="item.value">
              <span class="overview-value">{{ item.value }}</span>
              <button v-if="item.sourceId && activities.has(item.sourceId)" class="overview-source" type="button" :title="item.quote"
                :aria-label="`查看「${item.value}」的依据 · ${sourceLabel(item.sourceId)}`"
                @click="openSource(item.sourceId)">{{ sourceLabel(item.sourceId) }}</button>
            </li>
          </ul>
        </div>
      </dd>
    </div>
  </dl>
  <section class="overview-products" aria-label="涉及产品或机型">
    <h3>涉及产品或机型</h3>
    <ul v-if="overview?.products?.length" class="overview-product-list">
      <li v-for="item in overview.products" :key="item.model ? `model:${item.model}` : `category:${item.category}`">
        <strong>{{ item.model || item.category }}</strong>
        <span v-if="item.model && item.category" class="product-category">{{ item.category }}</span>
        <span class="overview-value">{{ item.relationship }}</span>
        <button v-if="activities.has(item.sourceId)" class="overview-source" type="button" :title="item.quote"
          :aria-label="`查看「${item.model || item.category}」的依据 · ${sourceLabel(item.sourceId)}`"
          @click="openSource(item.sourceId)">{{ sourceLabel(item.sourceId) }}</button>
      </li>
    </ul>
    <p v-else-if="overview" class="overview-unknown">暂无可确认的产品或机型</p>
    <details v-if="rawProducts.length" :key="customerKey" :open="!overview">
      <summary>原表登记</summary>
      <ul class="raw-products"><li v-for="value in rawProducts" :key="value">{{ value }}</li></ul>
    </details>
  </section>
</template>

<style scoped>
.overview-fields, .overview-message, .overview-products {
  margin: 0;
  padding: 16px clamp(16px, 3cqi, 32px);
  border-bottom: 1px solid var(--ucip-line);
}
.overview-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(175px, 100%), 1fr));
  gap: 12px 20px;
}
.overview-fields dt { margin: 0 0 7px; color: var(--muted); font-size: 12px; font-weight: 650; }
.overview-fields dd { margin: 0; overflow-wrap: anywhere; }
.overview-fields ul { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.overview-group + .overview-group { margin-top: 12px; }
.overview-category { margin-bottom: 6px; font-weight: 650; }
.overview-fields .overview-subcategories { padding-inline-start: 10px; border-inline-start: 2px solid var(--ucip-line); }
.overview-fields li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
.overview-value { padding: 2px 8px; border-radius: 6px; background: var(--ucip-tint); color: var(--ucip-accent); font-weight: 650; }
.overview-source { padding: 0; border: 0; background: transparent; color: var(--ucip-accent); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.overview-source:hover { text-decoration: underline; }
.overview-message, .overview-unknown { color: var(--muted); }
.overview-products { overflow-wrap: anywhere; }
.overview-products h3 { margin: 0 0 7px; color: var(--muted); font-size: 12px; font-weight: 650; }
.overview-products p { margin: 0; }
.overview-product-list, .raw-products { list-style: none; margin: 0; padding: 0; }
.overview-product-list { display: grid; gap: 6px; }
.overview-product-list li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
.overview-products .overview-value, .product-category, .overview-products details { font-size: 12px; }
.product-category, .overview-products details { color: var(--muted); }
.overview-products details { margin-top: 7px; }
.overview-products summary { cursor: pointer; width: fit-content; }
.raw-products { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 5px; }
.raw-products li { padding: 3px 8px; border: 1px solid var(--ucip-line); border-radius: 6px; }
</style>
