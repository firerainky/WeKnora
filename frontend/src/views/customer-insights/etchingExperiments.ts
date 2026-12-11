import * as XLSX from 'xlsx'

const experimentSheet = '实验记录'
const measurementSheet = '测量明细'
const demandSheet = '客户需求'

export type WorkbookRow = {
  sheet: string
  row: number
  fields: Record<string, string>
}

export type Experiment = {
  source: WorkbookRow
  id: string
  demandId: string
  version: string
  demand?: WorkbookRow
  demandStatus: string
  measurements: WorkbookRow[]
}

const key = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
export const field = (row: WorkbookRow, name: string) => row.fields[key(name)] ?? ''

function readRows(book: XLSX.WorkBook, name: string, headers: string[], identifiers: string[], optional = false) {
  const sheet = book.Sheets[name]
  if (!sheet && optional) return []
  if (!sheet?.['!ref']) throw new Error(`缺少「${name}」工作表，或工作表为空。`)
  const range = XLSX.utils.decode_range(sheet['!ref'])
  const cellText = (r: number, c: number) => {
    const cell = sheet[XLSX.utils.encode_cell({ r, c })]
    return cell?.t === 'e' || cell?.v == null ? '' : XLSX.utils.format_cell(cell).trim()
  }
  const columns = Array.from({ length: range.e.c - range.s.c + 1 }, (_, i) => i + range.s.c)
  const scan = (r: number) => columns.map(c => key(cellText(r, c)))
  const required = headers.map(key)
  let header = range.s.r
  while (header <= Math.min(range.e.r, range.s.r + 29) && !required.every(name => scan(header).includes(name))) header++
  if (header > Math.min(range.e.r, range.s.r + 29)) {
    throw new Error(`「${name}」的表头未识别。需要包含 ${headers.join('、')}。`)
  }
  const top = scan(header)
  const layered = name === experimentSheet && !top.includes('rate') && scan(header + 1).includes('rate')
  const sub = layered ? scan(header + 1) : []
  const bottom = layered ? scan(header + 2) : []
  const hasThirdRow = layered && bottom.includes('stage') && bottom.includes('size') && bottom.includes('chiporwafer')
  const names = top.map((name, i) => (hasThirdRow ? bottom[i] : '') || sub[i] || name)
  const duplicates = new Set(names.filter((name, i) => name && names.indexOf(name) !== i))
  const rows: WorkbookRow[] = []
  for (let r = header + (hasThirdRow ? 3 : layered ? 2 : 1); r <= range.e.r; r++) {
    const fields = Object.fromEntries(columns.flatMap((c, i) => {
      const name = names[i]
      return name && !duplicates.has(name) ? [[name, cellText(r, c)]] : []
    }))
    const row = { sheet: name, row: r + 1, fields }
    if (identifiers.every(label => field(row, label))) rows.push(row)
  }
  return rows
}

function groupBy<T>(rows: T[], getKey: (row: T) => string) {
  const index = new Map<string, T[]>()
  for (const row of rows) {
    const value = getKey(row)
    const group = index.get(value)
    if (group) group.push(row)
    else index.set(value, [row])
  }
  return index
}

const demandVersionKey = (id: string, version: string) => JSON.stringify([id, version])

export function readEtchingExperiments(bytes: ArrayBuffer, filename: string) {
  const book = XLSX.read(bytes, { type: 'array' })
  const records = readRows(book, experimentSheet, ['试验编号', '材料', '关联需求编号', '需求版本'], ['试验编号'])
  const demands = readRows(book, demandSheet, ['需求编号', '版本'], ['需求编号', '版本'], true)
  const measurements = readRows(book, measurementSheet, ['试验编号', '被刻蚀材料'], ['试验编号'], true)
  const getId = (row: WorkbookRow) => field(row, '试验编号')
  const experimentsById = groupBy(records, getId)
  const measurementsById = groupBy(measurements, getId)
  const demandsByVersion = groupBy(demands, row => demandVersionKey(field(row, '需求编号'), field(row, '版本')))
  const experiments: Experiment[] = records.map(source => {
    const id = getId(source)
    const demandId = field(source, '关联需求编号')
    const version = field(source, '需求版本')
    const matches = demandId && version ? demandsByVersion.get(demandVersionKey(demandId, version)) ?? [] : []
    const duplicateId = (experimentsById.get(id)?.length ?? 0) > 1
    return {
      source, id, demandId, version,
      demand: matches.length === 1 ? matches[0] : undefined,
      demandStatus: !demandId ? '未关联需求' : !version ? '缺少需求版本'
        : matches.length > 1 ? '需求编号及版本重复' : matches.length === 0 ? '未找到对应需求版本' : '',
      measurements: duplicateId ? [] : measurementsById.get(id) ?? [],
    }
  })
  const linkedDemands = new Set(experiments.flatMap(experiment => experiment.demand ? [experiment.demand] : []))
  const simulated = /模拟|模擬|synthetic|simulat/i.test(filename)
    || [experimentSheet, measurementSheet, demandSheet].some(name => {
      const sheet = book.Sheets[name]
      return sheet && ['A1', 'A2', 'A3', 'A4'].some(address => /模拟|模擬|synthetic|simulat/i.test(sheet[address]?.w ?? sheet[address]?.v ?? ''))
    })
    || records.some(row => /模拟|模擬|synthetic|simulat/i.test(field(row, '数据性质')))
    || demands.some(row => /模拟|模擬|synthetic|simulat/i.test(field(row, '数据性质／审核')))
  return { experiments, unlinkedDemands: demands.filter(row => !linkedDemands.has(row)), simulated }
}

export function experimentResult(row: WorkbookRow, metric: string, unitsColumn: string) {
  const value = field(row, metric)
  const unit = field(row, unitsColumn)
  return value && unit && !key(value).endsWith(key(unit)) ? `${value} ${unit}` : value
}
