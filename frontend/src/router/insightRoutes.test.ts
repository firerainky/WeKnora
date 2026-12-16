import assert from 'node:assert/strict'
import test from 'node:test'
import { createMemoryHistory, createRouter } from 'vue-router'
import { insightRoutes } from './insightRoutes'
import { rememberInsightEntry, takeLoginDestination } from '../utils/insightEntry'

test('embedded and standalone pages keep separate links and require login', () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/platform', children: insightRoutes(false) },
      ...insightRoutes(true),
    ],
  })
  for (const root of ['/ucip', '/platform/customer-insights']) {
    for (const suffix of ['', '/technical-review', '/etching-experiments', '/research', '/research/topic/123']) {
      const route = router.resolve(root + suffix)
      assert.ok(route.name)
      assert.equal(route.meta.requiresAuth, true)
      assert.equal(route.meta.standaloneInsights, root === '/ucip')
      assert.equal(router.resolve({ name: route.name, params: route.params }).href, root + suffix)
    }
    assert.equal(router.resolve(root + '/solution').name, router.resolve(root + '/technical-review').name)
    assert.equal(router.resolve(root + '/research-v2').name, router.resolve(root + '/research').name)
  }
})

test('only local standalone deep links survive login, once per tab', t => {
  const data = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: { setItem: data.set.bind(data), getItem: data.get.bind(data), removeItem: data.delete.bind(data) },
  })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous)
    else Reflect.deleteProperty(globalThis, 'sessionStorage')
  })
  for (const path of ['/ucip', '/ucip?tab=trends', '/ucip/technical-review?review=123#result']) {
    rememberInsightEntry(path)
    assert.equal(takeLoginDestination(), path)
    assert.equal(takeLoginDestination(), '/platform/knowledge-bases')
  }
  for (const path of ['/ucip-other', '//example.com', 'https://example.com/ucip', '/login']) {
    rememberInsightEntry(path)
    assert.equal(takeLoginDestination(), '/platform/knowledge-bases')
  }
})
