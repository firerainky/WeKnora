<script setup lang="ts">
import { ref, watch } from 'vue'
import type { ResearchDashboardFinding } from './researchDashboard'

const props = defineProps<{
  storageKey: string
  title: string
  plan: NonNullable<ResearchDashboardFinding['plan']>
}>()
const owner = ref('')
const note = ref('')
const message = ref('')

watch(() => props.storageKey, key => {
  owner.value = ''
  note.value = ''
  message.value = ''
  try {
    const stored = localStorage.getItem(key)
    if (!stored) return
    const input = JSON.parse(stored)
    if (typeof input.owner === 'string') owner.value = input.owner
    if (typeof input.note === 'string') note.value = input.note
  } catch {
    message.value = '无法读取此浏览器中的验证安排。'
  }
}, { immediate: true })

function save() {
  try {
    localStorage.setItem(props.storageKey, JSON.stringify({ owner: owner.value.trim(), note: note.value.trim() }))
    message.value = '验证安排已保存在此浏览器。'
  } catch {
    message.value = '无法保存验证安排，可复制计划留存。'
  }
}

async function copyPlan() {
  try {
    const { action, deliverable, constraint, matchQuote } = props.plan
    await navigator.clipboard.writeText([props.title, `验证动作：${action}`, `预期交付：${deliverable}`,
      `适用范围与缺口：${constraint}`, matchQuote && `技术匹配依据：${matchQuote}`,
      owner.value.trim() && `拟负责人：${owner.value.trim()}`, note.value.trim() && `待确认与安排：${note.value.trim()}`]
      .filter(Boolean).join('\n'))
    message.value = '已复制验证计划。'
  } catch {
    message.value = '浏览器未能访问剪贴板，可直接选择并复制正文。'
  }
}
</script>

<template>
  <form class="plan-actions" @submit.prevent="save">
    <h3>安排验证</h3>
    <label>拟负责人<input v-model="owner" maxlength="80" placeholder="姓名或团队" /></label>
    <label>待确认与安排<textarea v-model="note" maxlength="300" rows="2" placeholder="例如确认样片、测试条件或计划时间" /></label>
    <div><button type="submit">保存安排</button><button type="button" @click="copyPlan">复制验证计划</button></div>
    <p v-if="message" role="status">{{ message }}</p>
  </form>
</template>

<style scoped>
.plan-actions { display: grid; gap: 8px; margin-top: 20px; padding-top: 14px; border-top: 1px solid var(--ucip-line); }
h3, p { margin: 0; }
label { display: grid; gap: 4px; color: var(--muted); font-size: 13px; }
input, textarea, button { border: 1px solid var(--ucip-line); border-radius: 7px; background: var(--surface); color: var(--ink); font: inherit; padding: 5px 9px; }
input, textarea { max-width: 630px; }
button { color: var(--teal); cursor: pointer; }
.plan-actions > div { display: flex; flex-wrap: wrap; gap: 8px; }
p { color: var(--muted); font-size: 13px; }
</style>
