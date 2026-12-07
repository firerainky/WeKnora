import assert from 'node:assert/strict'
import test from 'node:test'
import type { ArchivedCompany } from './customerArchive'
import { buildCustomerProfile, latestCustomerProgress } from './customerProfile'
import type { SalesReport } from './salesReports'

const report: SalesReport = {
  id: 'report', documentId: 'workbook', sheet: '报告', row: 2, company: '示例企业', endCustomer: '',
  activityDate: '2026-11-18', reportDate: '2026-11-19', activity: '技术交流', model: '', application: '',
  purpose: '', issues: '', details: '', conclusion: '双方已完成规格确认。', nextAction: '准备报价',
}
const company: ArchivedCompany = {
  key: '示例企业', name: '示例企业', inputVersion: '1', demands: [], activities: [], reports: [],
  leads: [{ id: 'lead', sheet: '合并', row: 2, company: '示例企业', date: '2026-03-25', products: [], field: '', notes: '', action: '' }],
}

test('shows the latest recorded conclusion and displays a registration for a lead-only archive', () => {
  assert.deepEqual(latestCustomerProgress(company), { date: '2026-03-25', text: '展会登记' })
  assert.deepEqual(latestCustomerProgress({ ...company, reports: [report, { ...report, id: 'older', activityDate: '2026-11-05' }] }),
    { date: '2026-11-18', text: report.conclusion })
})

test('omits process-only labels from product registration while preserving source activities', () => {
  const labels = ['sputter', 'Etching', 'Sputtering / ICP Etching', '磁控溅射', 'エッチング', 'NE550', 'Etching equipment', 'Sputter chamber']
  const profile = buildCustomerProfile({ ...company, leads: [{ ...company.leads[0], products: labels }],
    reports: [{ ...report, model: 'ＳＰＵＴＴＥＲ' }] })
  assert.deepEqual(profile.products, ['NE550', 'Etching equipment', 'Sputter chamber'])
  assert.deepEqual(profile.activities.find(activity => activity.kind === 'lead')?.products, labels)
})
