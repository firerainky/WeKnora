export function parseReasoningOutput(output: string) {
  const text = output.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')
  // Ignore invisible separators outside JSON strings while preserving the source text.
  const json = text.replace(/"(?:[^"\\]|\\[\s\S])*"|[\u200B\uFEFF]/g, token =>
    token.startsWith('"') ? token : ' ',
  ).trim()
  try {
    return JSON.parse(json)
  } catch {
    if (json.startsWith('{') && json.endsWith('}')) {
      // Recover a missing outer delimiter only. Truncated text and values stay invalid.
      try { return JSON.parse(`${json}}`) } catch { /* Report the incomplete JSON below. */ }
    }
    throw new Error('智能体返回的简报 JSON 不完整或格式无效，请重新生成。')
  }
}
