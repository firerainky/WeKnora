import { useRoute, type RouteRecordRaw } from 'vue-router'

const pages = [
  ['customerInsights', '', () => import('../views/customer-insights/CustomerInsights.vue')],
  ['customerInsightTechnicalReview', '/technical-review', () => import('../views/customer-insights/CustomerInsights.vue'), '/solution'],
  ['etchingExperiments', '/etching-experiments', () => import('../views/customer-insights/EtchingExperiments.vue')],
  ['customerResearchDashboard', '/research', () => import('../views/customer-insights/ResearchDashboard.vue'), '/research-v2'],
  ['customerResearchDashboardDetail', '/research/:section/:id?', () => import('../views/customer-insights/ResearchDashboard.vue'), '/research-v2/:section/:id?'],
] as const

type PageName = typeof pages[number][0]
export function insightRoutes(standalone: boolean): RouteRecordRaw[] {
  const root = standalone ? '/ucip' : 'customer-insights'
  return pages.map(([name, suffix, component, alias]) => ({
    path: root + suffix,
    name: standalone ? 'ucip-' + name : name,
    ...(alias ? { alias: root + alias } : {}),
    component,
    meta: { standaloneInsights: standalone, requiresAuth: true, requiresInit: true },
  }))
}

// The same views render in either shell. Keep generated links (including
// open-in-new-tab and copied URLs) in the shell where they originated.
export function useInsightPage() {
  const route = useRoute()
  return (name: PageName) => route.meta.standaloneInsights ? 'ucip-' + name : name
}
