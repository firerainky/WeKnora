import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseReasoningOutput } from './customerBriefResponse'

test('accepts invisible separators between brief sections and preserves quoted text', () => {
  const demand = { text: '型号\u200B「A」与 "B"', source_ids: [1] }
  const nextStep = { text: '核对原始报告', source_ids: [1] }
  const output = `{"demand":${JSON.stringify(demand)}\u200B,\uFEFF"next_step":${JSON.stringify(nextStep)}}`

  assert.deepEqual(parseReasoningOutput(output), { demand, next_step: nextStep })
})

test('still rejects incomplete strings and invisible separators inside a source ID', () => {
  assert.throws(() => parseReasoningOutput('{"demand":{"text":"未完成'), /JSON 不完整/)
  assert.throws(() => parseReasoningOutput('{"demand":{"source_ids":[1\u200B2]}}'), /JSON 不完整/)
})
