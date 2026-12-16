<script setup lang="ts">
import { useInsightPage } from '@/router/insightRoutes'
import { computed, onBeforeUnmount, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { logout } from '@/api/auth'
import { rememberInsightEntry } from '@/utils/insightEntry'

const insightPage = useInsightPage()
defineProps<{ active?: 'customers' | 'review' | 'trends' | 'research' | 'research-v2' }>()

const route = useRoute()
const platformName = '客户需求与技术能力智能协同平台'
const router = useRouter()
const auth = useAuthStore()
const signingOut = ref(false)
const standaloneHref = computed(() => router.resolve({
  name: 'ucip-' + String(route.name), params: route.params, query: route.query, hash: route.hash,
}).href)

if (route.meta.standaloneInsights) {
  const title = document.title
  document.title = platformName
  onBeforeUnmount(() => { document.title = title })
}

async function signOut() {
  if (signingOut.value) return
  signingOut.value = true
  try {
    await logout()
  } catch {
    // Clear the local session even when the API is unavailable.
  }
  auth.logout()
  rememberInsightEntry('/ucip')
  await router.replace('/login')
}

const pages = [
  { id: 'customers', label: '客户档案' },
  { id: 'trends', label: '需求分析' },
  { id: 'review', label: '技术评估' },
  { id: 'research-v2', label: '研发洞察' },
] as const

function location(page: typeof pages[number]['id']) {
  if (page === 'review') return { name: insightPage('customerInsightTechnicalReview') }
  if (page === 'research-v2') return { name: insightPage('customerResearchDashboard') }
  return {
    name: insightPage('customerInsights'),
    query: page === 'customers' ? { source: route.query.source } : { tab: page },
  }
}
</script>

<template>
  <header class="ucip-heading">
    <h1>{{ platformName }}</h1>
    <div v-if="route.meta.standaloneInsights" class="ucip-account">
      <span>{{ auth.user?.username }}</span>
      <button type="button" :disabled="signingOut" @click="signOut">退出登录</button>
    </div>
    <a v-else :href="standaloneHref" target="_blank" rel="noopener" class="ucip-open">
      <t-icon name="jump" size="16px" /> 独立打开
    </a>
  </header>
  <nav class="ucip-navigation" :aria-label="platformName">
    <RouterLink v-for="page in pages" :key="page.id" v-slot="{ href, navigate }" :to="location(page.id)" custom>
      <a :href="href" :aria-current="active === page.id ? 'page' : undefined" @click="navigate">{{ page.label }}</a>
    </RouterLink>
  </nav>
</template>

<style src="./customerInsightsTheme.css"></style>
