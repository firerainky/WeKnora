import type { DepositionCase } from '../src/views/customer-insights/depositionComparison'
import type { Measurement } from '../src/views/customer-insights/processComparison'

export const depositionJournalLibrary = '爱发科技术期刊'

type Sample = Omit<DepositionCase, 'source' | 'pictures' | 'historicalRequirements'>
type VerifiedReport = { filename: string; hash: string; samples: (Sample & { page: number; reference: string })[] }
const film = (id: Measurement['id'], value: string, quote = value): Measurement => ({ id, value, quote })

export const depositionReports: VerifiedReport[] = [
  {
    filename: 'TJ84E_3 - Development of Sputtering System ULDiS-1500PHL for Optical Film Deposition.pdf',
    hash: 'a1abdaba678247eb224a393e8b520464',
    samples: ['a-Si:H', 'SiO2'].map(material => ({
      id: `TJ84E_3-${material}`, material, materialLabel: material === 'SiO2' ? 'SiO₂（二氧化硅）' : 'a-Si:H（氢化非晶硅）',
      model: 'ULDiS-1500PHL', method: 'sputter', diameter: 300,
      application: '近红外带通滤光片',
      configuration: '溅射研发实测 · Ø300 mm · 边缘排除 10 mm · 已优化靶功率',
      measurements: [film('filmWiw', '≤0.15%', '≤ ±0.15% · 厚度分布 · 边缘排除 10 mm')],
      page: 4, reference: '§4.2 / Fig. 9',
    })),
  },
  {
    filename: 'TJ84E_2 - Development of Deposition Technologies and Processes for Phase Change Memory.pdf',
    hash: 'fbed9dd1fbdc1ba1976c8ed68a4aa924',
    samples: [{
      id: 'TJ84E_2-OTS', material: 'OTS', materialLabel: 'OTS（阈值开关薄膜）', model: '机型未披露',
      method: 'sputter', diameter: 300, carrier: 'substrate', application: '相变存储器选通器件',
      configuration: '溅射研发实测 · Ø300 mm 基板',
      measurements: [
        film('filmMeanThickness', '23.8 nm', '23.8 nm（平均值，测点范围 22.7–25.2 nm）'),
        film('filmWiw', '2.3%', '2.3%（1σ）'),
      ],
      page: 5, reference: 'Fig. 6',
    }],
  },
  {
    filename: 'TJ85E_2 - Development of Sputtering Module SEGul for Forming GaN Epitaxial Thin Films.pdf',
    hash: 'd6a0ec91acc7f151e6cff9e96f541ee8',
    samples: [{
      id: 'TJ85E_2-n-GaN', material: 'n-GaN', materialLabel: 'n-GaN（n 型氮化镓）', model: 'SEGul',
      method: 'sputter', diameter: 200, carrier: 'chip', application: 'RaSE 外延成膜',
      configuration: '反应溅射研发实测 · 8 英寸载台上布置 5 处小片 · 蓝宝石及 GaN/蓝宝石试样',
      measurements: [
        film('filmMeanThickness', '101.5 nm', '101.5 nm（小片测点平均）'),
        film('filmResistivity', '352 μΩ·cm', '352 μΩ·cm（小片测点平均）'),
      ],
      page: 5, reference: '§3.2 / Table 1',
    }],
  },
  {
    filename: 'TJ83E_1 - Manufacturing Technology for Functional Material Films for Automotive MEMS Sensors.pdf',
    hash: '092852b5ef9687df18dd12463de0c5ab',
    samples: [
      {
        id: 'TJ83E_1-PZT', material: 'PZT', materialLabel: 'PZT（锆钛酸铅）', model: 'SME-200',
        method: 'sputter', application: '车用压电 MEMS',
        configuration: '射频磁控溅射研发实测 · Pt/Si · 常规沉积工艺的压电测试样品',
        measurements: [film('filmThickness', '2.0 μm', '2.0 μm（压电特性测试样品）')],
        page: 4, reference: '§3.1',
      },
      {
        id: 'TJ83E_1-VOx', material: 'VOx', materialLabel: 'VOx（氧化钒）', model: 'SME-200',
        method: 'sputter', application: '非制冷红外传感器',
        configuration: '脉冲直流反应磁控溅射研发实测 · 热氧化 Si · 电阻温度系数测试样品',
        measurements: [film('filmThickness', '50 nm', '50 nm（电阻温度系数测试样品）')],
        page: 4, reference: '§3.2 / Fig. 6',
      },
    ],
  },
]

export const tinReport = {
  filename: '(提出用修正)ULVAC TiN RFQ 20181022 ULVAC anser 220704ーSMIC.pdf',
  hash: '52a64eccdd971e6ee3b6d12f363572b8',
}

type TextChunk = { chunk_index: number; content: string }

export function readTiNDepositionSamples(chunks: TextChunk[]): (Sample & { page: number; reference: string })[] {
  const content = [...chunks].sort((a, b) => a.chunk_index - b.chunk_index)
    .map(chunk => chunk.content.normalize('NFKC').replace(/\s+/g, ' ').trim())
    .reduce((joined, next) => {
      // WeKnora repeats a suffix of the previous chunk at the start of the next.
      let overlap = Math.min(joined.length, next.length)
      while (overlap > 0 && !joined.endsWith(next.slice(0, overlap))) overlap--
      return overlap >= 12 ? joined + next.slice(overlap) : `${joined} ${next}`
    }, '')
  const block = /Dep\. Rate\s*\(A\/min\)(.*?)Thickness Uni\.\s*\(WIW,\s*%,\s*1σ\)(.*?)Thickness Uni\.\s*\(WTW,\s*%,\s*1σ\)(.*?)Thickness Uni\.\s*\(LTL/i.exec(content)
  if (!block) return []
  const units = ['A/min', '%', '%'] as const
  const ids = ['filmRate', 'filmWiw', 'filmWtw'] as const
  const values = units.map((unit, index) => {
    const value = '\\d+(?:\\.\\d+)?(?:\\s*[~–-]\\s*\\d+(?:\\.\\d+)?)?'
    const pair = new RegExp(`OK\\s+F1\\)\\s*(${value})\\s*${unit}\\s+F4\\)\\s*(${value})\\s*${unit}`, 'i').exec(block[index + 1])
    return pair ? [pair[1], pair[2]] : undefined
  })
  const setup = /(\d+)\s*mm EE\s*&\s*(\d+)\s*-pt fixed at\s*(\d+)\s*A\s*&\s*Stress tensile/i.exec(block[1])
  if (values.some(value => !value) || !setup) return []
  return ['F1', 'F4'].map((chamber, chamberIndex) => ({
    id: `TiN-PVD-${chamber}`, material: 'TiN', materialLabel: `TiN（氮化钛）· ${chamber} 腔`,
    model: '机型未确认', method: 'sputter', carrier: 'substrate',
    application: 'TiN PVD 验证实测',
    configuration: `边缘排除 ${setup[1]} mm · ${setup[2]} 点 · 名义膜厚 ${setup[3]} Å · 拉应力条件`,
    measurements: ids.map((id, index) => {
      const unit = units[index] === '%' ? '%' : ' Å/min'
      const value = `${values[index]![chamberIndex].replace(/[–-]/g, '~')}${unit}`
      return film(id, value, index === 0 ? value : `${value}（1σ）`)
    }),
    page: 2, reference: `TiN PVD 实测栏 / ${chamber}`,
  }))
}
