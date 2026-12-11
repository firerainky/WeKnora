<script setup lang="ts">
import { useRoute } from 'vue-router'

defineProps<{ active?: 'customers' | 'review' | 'trends' | 'research' | 'research-v2' }>()

const route = useRoute()
const platformName = '客户需求与技术能力智能协同平台'
const pages = [
  { id: 'customers', label: '客户档案' },
  { id: 'review', label: '技术初审' },
  { id: 'trends', label: '需求趋势' },
  { id: 'research-v2', label: '研发洞察' },
] as const

function location(page: typeof pages[number]['id']) {
  if (page === 'review') return { name: 'customerInsightTechnicalReview' }
  if (page === 'research-v2') return { name: 'customerResearchDashboard' }
  return {
    name: 'customerInsights',
    query: page === 'customers' ? { source: route.query.source } : { tab: page },
  }
}
</script>

<template>
  <header class="ucip-heading">
    <h1>{{ platformName }}</h1>
  </header>
  <nav class="ucip-navigation" :aria-label="platformName">
    <RouterLink v-for="page in pages" :key="page.id" v-slot="{ href, navigate }" :to="location(page.id)" custom>
      <a :href="href" :aria-current="active === page.id ? 'page' : undefined" @click="navigate">{{ page.label }}</a>
    </RouterLink>
  </nav>
</template>

<style src="./customerInsightsTheme.css"></style>
