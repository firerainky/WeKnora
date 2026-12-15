import { test } from 'node:test'
import assert from 'node:assert/strict'
import example from '../../../../docs/poc/technical-review/example.json' with { type: 'json' }
import type { AgentReview } from './agentReview'
import { numericalNote, reviewConclusion } from './reviewComparison'

const rows = (example as AgentReview).metrics
test('evaluates historical readings separately from acceptance under identical conditions', () => {
  const notes = rows.slice(0,3).map(m => numericalNote(m.target, m.comparisons[0]))
  assert.match(notes[0], /端点/)
  assert.match(notes[1], /若统计口径一致.*2.04 个百分点/)
  assert.match(notes[2], /238 nm\/min（11.9%）/)
  assert.match(reviewConclusion(rows), /复核/)
  assert.match(reviewConclusion(rows), /暂无直接对照/)
})
test('incompatible data and non-measurements do not produce numerical claims', () => {
  const { target, comparisons: [reading] } = rows[2]
  assert.equal(numericalNote(target, { ...reading, comparability: 'incompatible' }), '')
  assert.equal(numericalNote(target, { ...reading, evidence_type: 'specification' }), '')
})
