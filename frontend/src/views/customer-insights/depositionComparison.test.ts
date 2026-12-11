import assert from 'node:assert/strict'
import test from 'node:test'
import { depositionReports, readTiNDepositionSamples } from '../../../server/depositionEvidence'
import { compareDepositionDemand, requestedProcess, type DepositionCase } from './depositionComparison'
import { comparisonRowGroups } from './processComparison'

const samples: DepositionCase[] = depositionReports.flatMap(report => report.samples.map(sample => ({
  ...sample, pictures: [], historicalRequirements: '',
})))

test('routes deposition and etching without interpreting film thickness as a second process', () => {
  assert.equal(requestedProcess('300 mm SiO₂ 成膜'), 'deposition')
  assert.equal(requestedProcess('PZT 刻蚀，膜厚 100 nm'), 'etching')
  assert.equal(requestedProcess('SiO₂ 成膜和刻蚀'), 'mixed')
})

test('matches a film and compares each requested metric with measurements from its sample', () => {
  const { cases } = compareDepositionDemand(samples, '300 mm 基板做 OTS 成膜，平均膜厚 20–30 nm；片内膜厚均匀度（1σ）≤3%；片间均匀度≤2%；颗粒 < 50')
  assert.equal(cases.length, 1)
  assert.deepEqual(cases[0].rows.map(row => row.judgment.label), ['数值满足', '口径待确认', '缺实测', '缺实测'])
  assert.match(cases[0].rows[0].observed, /^23\.8 nm（平均值/)
  assert.match(cases[0].rows[1].observed, /2\.3%（1σ）/)
})

test('flags incompatible dimensions, methods and measurement statistics', () => {
  const result = compareDepositionDemand(samples, '200 mm 基板 PECVD SiO₂，WIW（1σ）<0.2%')
  assert.ok(result.cases[0].contextIssue)
  assert.match(result.cases[0].rows[0].judgment.detail!, /σ/)
  assert.equal(compareDepositionDemand(samples, 'P-GaN 成膜').cases.length, 0)
  assert.equal(compareDepositionDemand(samples, 'a-Si 成膜').cases.length, 0)
  assert.equal(compareDepositionDemand(samples, 'PZT 和 SiO2 成膜').cases.length, 0)
  const gan = compareDepositionDemand(samples, '8 英寸晶圆外延 n-GaN，平均膜厚 90–110 nm；平均电阻率 <0.4 mΩ·cm')
  assert.ok(gan.cases[0].contextIssue)
  assert.match(gan.cases[0].rows[1].judgment.detail!, /数值满足/)
  assert.equal(compareDepositionDemand(samples, 'OTS 膜厚 20–30 nm').cases[0].rows[0].judgment.label, '口径待确认')
})

test('shows supplemental deposition metrics without repeating a measurement already used for a related target', () => {
  const { cases, targets } = compareDepositionDemand(samples, 'OTS 成膜，膜厚 20–30 nm')
  const [requested, supplemental] = comparisonRowGroups(targets, cases[0])
  assert.equal(requested.rows[0].judgment.label, '口径待确认')
  assert.match(requested.rows[0].observed, /^23\.8 nm/)
  assert.deepEqual(supplemental.rows.map(row => [row.label, row.observed, row.judgment.label]), [
    ['片内膜厚均匀度（WIW）', '2.3%（1σ）', '本次未要求'],
  ])
})

test('extracts chamber results from verified report blocks and converts angstroms per minute', () => {
  const start = 'Dep. Rate (A/min) >200 Comply 2mm EE & 21-pt fixed at 200A & Stress tensile OK F1)220~230A/min F4)240~250A/min'
  const middle = 'Thickness Uni. (WIW, %, 1σ) <2% Comply OK F1)0.9~1.2% F4)0.7~1.0%'
  const end = 'Thickness Uni. (WTW, %, 1σ) <2% Comply OK F1)0.9% F4)1.19% Thickness Uni. (LTL, %, 1σ)'
  const chunks = [
    { chunk_index: 13, content: middle.slice(-26) + ' ' + end },
    { chunk_index: 12, content: start + ' ' + middle },
  ]
  const parsed = readTiNDepositionSamples(chunks)
  assert.equal(parsed.length, 2)
  assert.equal(readTiNDepositionSamples([chunks[1]]).length, 0)
  const cases = parsed.map(sample => ({ ...sample, historicalRequirements: '', pictures: [] }))
  const result = compareDepositionDemand(cases, 'TiN PVD，沉积速率 ≥24 nm/min；膜厚 ≤30 nm；WTW（1σ）≤1%')
  assert.deepEqual(result.cases.map(item => item.rows.map(row => row.judgment.label)), [
    ['数值未满足', '缺实测', '口径待确认'],
    ['数值满足', '缺实测', '口径待确认'],
  ])
})
