import * as XLSX from 'xlsx'

export interface SemiconLead {
  id: string
  sheet: string
  row: number
  company: string
  date: string
  products: string[]
  field: string
  notes: string
  action: string
}

const headers = {
  company: '会社名',
  date: '日付',
  products: '製品別',
  field: '分野',
  notes: 'コメント(商談明細)',
  action: 'アクション',
}

export function normalizeCompany(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
}

function normalizeHeader(value: string) {
  return normalizeCompany(value).replace(/^\d+[.、]/, '')
}

export function readSemiconLeads(buffer: ArrayBuffer): SemiconLead[] {
  const book = XLSX.read(buffer, { type: 'array' })
  const sheets = book.Sheets['合并'] ? ['合并'] : book.SheetNames
  const leads: SemiconLead[] = []
  let foundHeader = false

  for (const sheet of sheets) {
    const worksheet = book.Sheets[sheet]
    const dimensions = worksheet['!ref']
    if (!dimensions) continue
    const firstRow = XLSX.utils.decode_range(dimensions).s.r
    const rows = XLSX.utils.sheet_to_json<string[]>(worksheet, {
      header: 1,
      raw: false,
      dateNF: 'yyyy-mm-dd',
      defval: '',
      blankrows: true,
    })
    const headerIndex = rows.findIndex(row => {
      const names = row.map(normalizeHeader)
      return names.includes(headers.company) && names.includes(headers.notes)
    })
    if (headerIndex < 0) continue
    foundHeader = true
    const names = rows[headerIndex].map(normalizeHeader)
    const columns = Object.fromEntries(
      Object.entries(headers).map(([key, name]) => [key, names.indexOf(name)]),
    ) as Record<keyof typeof headers, number>
    for (let index = headerIndex + 1; index < rows.length; index++) {
      const cells = rows[index]
      const read = (key: keyof typeof headers) => cells[columns[key]]?.trim() ?? ''
      const company = read('company')
      if (!company || normalizeHeader(company) === headers.company) continue
      const row = firstRow + index + 1
      leads.push({
        id: `${sheet}:${row}`,
        sheet,
        row,
        company,
        date: read('date'),
        products: [...new Set(read('products').split(/[,，、;；\n]+/).map(value => value.trim()).filter(Boolean))],
        field: read('field'),
        notes: read('notes'),
        action: read('action'),
      })
    }
  }

  if (!foundHeader) throw new Error('未找到「会社名」和「商談明細」列，请检查线索表格式。')
  return leads
}

export function rankLeadLabels(leads: SemiconLead[], labels: (lead: SemiconLead) => string[]) {
  const counts = new Map<string, { label: string; count: number }>()
  for (const lead of leads) {
    const unique = new Set<string>()
    for (const label of labels(lead)) {
      const key = normalizeCompany(label)
      if (!key || unique.has(key)) continue
      unique.add(key)
      const existing = counts.get(key)
      if (existing) existing.count++
      else counts.set(key, { label, count: 1 })
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}
