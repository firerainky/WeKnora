import { createSessions } from '@/api/chat'
import { useStream } from '@/api/chat/streame'
import { analysisStreamError, type AnalysisStreamEvent } from './customerAnalysisStream'

export function useCustomerAnalysisChat() {
  const stream = useStream()

  return async (title: string, prompt: string, request: unknown, signal: AbortSignal) => {
    signal.throwIfAborted()
    const session = await createSessions({ title })
    signal.throwIfAborted()
    if (!session.success || !session.data?.id) throw new Error('无法建立分析对话，请稍后重试。')

    let output = ''
    let completed = false
    let failure = ''
    let timedOut = false
    stream.onChunk((event: AnalysisStreamEvent) => {
      if (event.response_type === 'answer' && typeof event.content === 'string') {
        output = event.data?.replace ? event.content : output + event.content
      } else if (event.response_type === 'complete') {
        completed = true
      } else if (event.response_type === 'error') {
        failure = analysisStreamError(event)
      } else if (event.response_type === 'stop' && !failure) {
        failure = '普通问答提前停止，未返回完整分析。'
      }
    })
    const abort = () => stream.stopStream()
    signal.addEventListener('abort', abort, { once: true })
    const timer = setTimeout(() => {
      timedOut = true
      abort()
    }, 65_000)
    try {
      await stream.startStream({
        session_id: session.data.id,
        query: `${prompt}\n\n${JSON.stringify(request)}`,
        method: 'POST',
        url: '/api/v1/knowledge-chat',
        agent_enabled: false,
        web_search_enabled: false,
        disable_title: true,
      })
      signal.throwIfAborted()
      if (failure) throw new Error(failure)
      if (completed && output.trim()) return output
      if (timedOut) throw new Error('问答模型在 65 秒内未完成分析。')
      if (stream.error.value) throw new Error(analysisStreamError({ content: stream.error.value }))
      throw new Error('问答连接在返回完整分析前关闭。')
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
    }
  }
}
