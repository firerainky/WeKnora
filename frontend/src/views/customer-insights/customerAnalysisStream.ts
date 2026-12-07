export type AnalysisStreamEvent = {
  response_type?: string
  content?: unknown
  data?: { replace?: boolean; error?: unknown; message?: unknown; error_type?: unknown }
}

export function analysisStreamError(event: AnalysisStreamEvent) {
  const detail = [event.content, event.data?.error, event.data?.message, event.data?.error_type]
    .filter(value => typeof value === 'string').join(' ')
  if (/SSRF validation|resolves to restricted IP|SSRF check/i.test(detail)) {
    return '模型域名解析到内网或代理虚拟 IP，已被出站安全检查拦截。请检查模型地址和网络解析。'
  }
  if (/Failed to get chat model|get_chat_model_failed|model.{0,20}not configured/i.test(detail)) {
    return '无法初始化工作空间的问答模型。请检查模型配置和模型服务连通性。'
  }
  if (/HTTP (?:401|403)\b/i.test(detail)) return '问答请求未通过登录或权限验证。'
  if (/HTTP 429\b|rate limit|限流/i.test(detail)) return '问答服务当前限流，请稍后重试。'
  const status = /HTTP (\d{3})\b/i.exec(detail)?.[1]
  if (status) return `问答接口请求失败（HTTP ${status}）。`
  return '问答服务返回了错误，未能生成完整分析。'
}
