import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analysisStreamError } from './customerAnalysisStream'

test('explains model DNS failures without displaying the provider error verbatim', () => {
  const message = analysisStreamError({ content: 'baseURL SSRF check failed: hostname model.example resolves to restricted IP 198.18.0.26' })
  assert.match(message, /模型域名解析到内网或代理虚拟 IP/)
  assert.doesNotMatch(message, /198\.18\.0\.26|model\.example/)
  assert.match(analysisStreamError({ data: { error_type: 'get_chat_model_failed' } }), /无法初始化/)
})

test('reports transport and vendor limits separately from partial output', () => {
  assert.match(analysisStreamError({ content: 'stream failed: Error: HTTP 403' }), /登录或权限/)
  assert.match(analysisStreamError({ content: 'stream failed: Error: HTTP 502' }), /HTTP 502/)
  assert.match(analysisStreamError({ data: { message: 'rate limit' } }), /限流/)
})
