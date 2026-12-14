export type Grade = 'T0' | 'T1' | 'T2' | 'T3'

// Only inspect text belonging to the current item. Never use the model title,
// previous report, business grade or a different item's evidence as a target.
const administrative =
  /代理店|提携先|合作伙伴|商社|専門家として|人脈作り|验收条件交涉|搬入業者|転職|仅交换名片|秘密|^(?:下周访问|なし|无|暂无|无需求|预算申请中|予算申請中|采购了|购买了|購入済|導入済)/
const issue =
  /残留|裂纹|不良|損傷|损伤|剥がれ|技术性能短板|性能差距|未达要求|均匀性表现不及|形变量不够|验证.{0,10}(?:性能|兼容)|打样结果|打样确认|需求.{0,12}(?:速率|应力)|沉积速率|力学性能|膜层应力|挥发/
const configuration =
  /兼容|选配|配置|平移至|改造|腔体|(?:N2|CDA)\s*VENT|チャンバー追加|追加チャンバー|仕様書.{0,10}合意|仕様合意|反転機能|到達圧力|効率は|量産する必要|追加必要|漏率|leak test|承载|対応必要|config確認|(?:刻蚀|エッチング)用.{0,35}(?:询问|咨询|お問い合わせ)/i
const metric =
  /均匀|均一|膜厚|厚度|深度|孔径|直径|角度|垂直度|损伤层|速率|选择比|粗糙|再现性|折射率|应力|真空度|压力|温度|粒子|颗粒|漏率|线宽|刻蚀|蚀刻|镀膜|深さ|エッチング|許容|搬送|承载|particle|uniformity|etch rate|selectivity|\bTT\b|TT目標|t\/t時間|\bCD\b/i
const value = /\d\s*(?:%|°|℃|nm|[μu]m|mm|g\b|kg|pa\b|s\b|枚まで|min\b|秒|秒間)|[<>≤≥≦≧]\s*=?\s*\d/i
const excluded =
  /我司|我方|只能保证|竞品|竞社|对手|竞手|实测|实际|现状|当前|目前|现有|原计划|打样结果|実績|現状|暫定|暂定|示例|未确定|不要求|无需|未要求|目标未定|基板尺寸|チップサイズ|掩膜|マスク|竞对|現在|现阶段|未提出|没有要求|尚未|可能性|预估|重复性不足|性能短板|供应商|我社|弊社|参考|現行|对比值|实绩|未达标|不作为|非目标|不需要|未确认|计划交期/
const incomingSize =
  /(?:基板|晶圆|芯片|来料|ウェハ).{0,6}(?:尺寸|厚度|直径|サイズ)|(?:晶圆|基板|芯片|ウェハ).{0,5}\d+\s*mm|\d+\s*mm.{0,5}(?:晶圆|基板|芯片|ウェハ)/
const explicit =
  /客户(?:要求|希望|认可|期望)|顧客要求|客先要求|目標|要求|目标|希望|必要|需要|验收|許容|指定|以内|以上|以下|[<>≤≥≦≧]/
function target(line: string) {
  if (excluded.test(line)) return false
  if (/(?:规格|仕様|限定化定義).{0,30}\d+mm.{1,24}(?:MAX|上限|下限)\s*\d+mm/i.test(line)) return true
  if (/(?:nm|μm|um)の.{1,10}をエッチング/.test(line)) return true
  if (/(?:验收|客户要求).{0,25}(?:不得|不允许|禁止).{0,12}(?:裂纹|残留|缺陷|划痕|气泡|剥落|漏气)/.test(line))
    return true
  if (
    /(?:客户要求|温度|控温|温控|温調|温度範囲).{0,12}[-+]?\d+(?:\.\d+)?\s*(?:°C|度)?\s*[-~至到–—〜]\s*[-+]?\d+(?:\.\d+)?\s*(?:°C|度)\s*(?:可调|可調|调节|調整)/i.test(
      line,
    ) &&
    !/角度|倾角|倾斜|旋转|转角/.test(line)
  )
    return true
  if (!value.test(line)) return false
  if (/\d\s*(?:kg|g)\b/i.test(line) && /搬运|承载|対応必要|搬送/.test(line)) return true
  if (!metric.test(line) || /(?:报价|金额|交期|納期|价格|価格|台数|预算)/.test(line)) return false
  if (incomingSize.test(line)) return false
  if (/保证/.test(line) && !/客户.{0,15}需要保证|客户认可|客户要求|客户希望|RFQ|验收/.test(line)) return false
  return (
    explicit.test(line) ||
    /(?:沉积厚度|膜厚(?:范围)?|深さ|深度|孔径|线宽|均匀性|刻蚀速率|镀膜|エッチング|t\/t時間)\s*[:：为は]?\s*\d|\d\s*(?:nm|[μu]m).{0,10}(?:深|线宽|エッチング)/i.test(
      line,
    )
  )
}

// A test task can establish T2. Test results alone cannot set a T3 acceptance target.
function concreteValidation(quote: string) {
  return quote.normalize('NFKC').split(/[。；;\n]/).some((line) => {
    if (/取消|无需|暂不|未开展|没有打样|不打样|尚无|仅咨询|仅预约/.test(line)) return false
    return (
      /打样结果显示|打样.{0,16}(?:未达|不符|不及)|(?:推进|开展|进行|完成).{0,16}(?:设备|工艺|薄膜|基板|样品)打样/.test(line) ||
      /(?:试验用|测试用|验证用).{1,22}(?:验证|测试|上机)/.test(line) ||
      /(?:使用|采用|通过).{1,20}(?:腐蚀|刻蚀|溅射|沉积|剥离|注入).{0,20}(?:剥离|成膜|去除|加工|制备)/.test(line)
    )
  })
}

export function classifyTechnical(evidence: string[], validation: string[] = []) {
  const lines = evidence
    .flatMap((quote) => quote.split(/[。；;\n]/).map((part) => ({ quote, text: part.normalize('NFKC').trim() })))
    .filter((x) => x.text)
  const result = (grade: Grade, reason: string, quote: string) => ({ grade, reason, quote })
  const goal = lines.find((l) => {
    // A supplier comparison may follow a distinct customer target on the same line.
    const clauses = l.text.split(/[,、(]|→/)
    if (/(?:我司|竞品|竞手|我方|实测)/.test(l.text) && !/(客户|期望|要求|目标|认可)/.test(l.text)) return false
    if (/(?:未确认|已取消|并非目标|不作为|目标未定|不需要|无需|尚未确定)/.test(l.text)) return false
    return (
      target(clauses[0]) ||
      target(l.text) ||
      clauses.slice(1).some((c) => /客户要求|客户认可|客户希望|客先要求/.test(c) && target(c))
    )
  })
  if (goal) return result('T3', '可核对的目标或验收条件', goal.quote)
  const problem = lines.find(
    (l) =>
      issue.test(l.text) ||
      configuration.test(l.text) ||
      (metric.test(l.text) &&
        ((value.test(l.text) && !incomingSize.test(l.text)) ||
          /改善|提升|降低|减少|抑制|改进|优化|解决|問題|问题|要求|目标/.test(l.text))),
  )
  if (problem) return result('T2', '具体任务、配置或技术问题', problem.quote)
  const task = validation.find(concreteValidation)
  if (task) return result('T2', '有具体工艺或设备验证任务', task)
  const admin = lines.find((l) => administrative.test(l.text))
  if (
    !lines.length ||
    admin ||
    lines.every((l) => /^(?:报价|价格|预算|交期|納期|金额|采购金额|订单金额)/.test(l.text))
  )
    return result('T0', '没有独立技术任务', admin?.quote || lines[0]?.quote || '')
  return result('T1', '仅有方向、用途或设备线索', lines[0].quote)
}
