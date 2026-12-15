import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readModelJSON, screenDemand } from './reviewScreening'

test('noise never starts a model session', async () => {
  for (const demand of ['咕咕咕', '。。。', 'hello!', '测试']) {
    assert.match(await screenDemand(demand, async () => assert.fail('model called')) || '', /没有可评估/)
  }
})

test('refusal is specific and does not repeat generated advice', async () => {
  for (const [decision, label] of Object.entries({
    unrelated: '没有可评估', missing_subject: '加工对象', missing_process: '工艺', missing_goal: '目标',
  })) {
    const refusal = await screenDemand('希望采购设备', async () => JSON.stringify({ decision, answer: 'unsafe advice' }))
    assert.ok(refusal?.includes(label))
    assert.ok(!refusal?.includes('unsafe advice'))
  }
})

test('explicit qualitative defects and abbreviations require no other parameters', async () => {
  for (const [subject, goal] of [['InP', '侧壁残留'], ['PZT', 'WIW <5%']]) {
    const input = subject + '刻蚀，' + goal
    assert.equal(await screenDemand(input, async () => JSON.stringify({ decision: 'ready', subject, goal })), null)
  }
})

test('bad classification never authorizes a review', async () => {
  for (const text of ['无', '{}', '{"decision":"ready","subject":"Si","goal":"刻蚀"}', '{"decision":"toString"}']) {
    await assert.rejects(screenDemand('InP刻蚀', async () => text))
  }
  assert.deepEqual(readModelJSON('<thinking>draft</thinking>\n{"ok":true}'), { ok: true })
  assert.throws(() => readModelJSON('<thinking>{"ok":true}'))
})

test('multiple literal clauses may have different separators, never invented requirements', async () => {
  const demand = 'PZT 刻蚀，WIW <5%。\n薄膜铌酸锂刻蚀，侧壁角度 ≥60°'
  const classify = (goal: string) => async () => JSON.stringify({ decision: 'ready', subject: 'PZT 刻蚀，薄膜铌酸锂刻蚀', goal })
  assert.equal(await screenDemand(demand, classify('WIW <5%；侧壁角度 ≥60°')), null)
  await assert.rejects(screenDemand(demand, classify('WIW <5%；侧壁角度 ≥90°')))
})
