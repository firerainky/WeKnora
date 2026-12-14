export class TrendModelResponseError extends Error {
  constructor(message: string, readonly feedback = '') { super(message) }
}

const jsonRetry = `上一次输出没有通过 JSON 或字段校验。请从输入重新生成一次，只输出完整 JSON，不要附加解释。字符串内的英文双引号必须写成转义双引号，例如 "quote":"客户说\\\"需要试样\\\""。提取任务中可用 quoteField 单独注明引用来自哪个字段，quote 只写单元格原文，例如 {"quoteField":"company","quote":"示例公司"}；引用如含特殊标点，可改摘更短的连续原文。逐个核对输入编号和引用。`

const reportRetry = '请按本份报告的编号重新输出完整 JSON 数组。owner.quote 为客户原名文本，事项 quote 为一个整数，requirements、validation、commercial、context 为整数数组，编号须来自本次 segments。products 和 applications 只能用允许的原字符串，不确定填 []。材料工艺与 pairs 不确定时也用 []。'

export function validateTrendResponse<T>(output: string, validate: (result: unknown) => T) {
  const text = output.trim()
  // Some chat models wrap the payload in Markdown or introduce a single fenced block.
  const blocks = [...text.matchAll(/```(?:json\b)?\s*([\s\S]*?)```/gi)]
  const candidates = blocks.length === 1 ? [text, blocks[0][1].trim()] : [text]
  let parsed = false
  let failure: TrendModelResponseError | undefined
  for (const candidate of candidates) {
    let raw: unknown
    try { raw = JSON.parse(candidate) } catch { continue }
    parsed = true
    try { return { raw, result: validate(raw) } } catch (error) {
      if (!(error instanceof TrendModelResponseError)) throw error
      if (error.feedback) failure = error
    }
  }
  if (failure) throw failure
  throw new TrendModelResponseError(parsed ? '模型返回的字段或原文引用未通过校验' : '模型返回的 JSON 无法解析')
}

export async function requestTrendResponse<T>(prompt: string, input: string, generate: (query: string) => Promise<string>,
  validate: (result: unknown) => T, indexedReport = false) {
  const query = `${prompt}\n\n${input}`
  try {
    return validateTrendResponse(await generate(query), validate)
  } catch (error) {
    if (!(error instanceof TrendModelResponseError)) throw error
    try {
      const feedback = error.feedback ? `\n本次需要修正的字段：${error.feedback}` : ''
      return validateTrendResponse(await generate(`${prompt}\n${indexedReport ? reportRetry : jsonRetry}${feedback}\n\n${input}`), validate)
    } catch (retryError) {
      if (!(retryError instanceof TrendModelResponseError)) throw retryError
      throw new TrendModelResponseError(`${retryError.message}（已自动重试）`, retryError.feedback)
    }
  }
}
