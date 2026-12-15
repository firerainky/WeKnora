export const backend = new URL(process.env.CUSTOMER_ARCHIVE_WEKNORA_URL || 'http://127.0.0.1:8080')
export type Headers = Record<string, string>
export type Library = { id: string; name: string }
export type Principal = { scope: string; headers: Headers; libraries: Library[] }
export class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export async function upstream(path: string, headers: Headers, body?: object, timeout = 30_000, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(timeout)
  const response = await fetch(new URL(`/api/v1${path}`, backend), {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  })
  if (!response.ok) {
    await response.body?.cancel()
    if (response.status === 401) throw new RequestError(401, 'WeKnora 登录已过期，请重新登录')
    if (response.status === 403) throw new RequestError(403, '当前账号无权访问所需 WeKnora 资料或问答功能')
    throw new RequestError(502, `WeKnora 接口请求失败（HTTP ${response.status}）`)
  }
  return response
}

export async function upstreamJSON(path: string, headers: Headers, body?: object) {
  return (await upstream(path, headers, body)).json()
}

export function selectLibrary(libraries: Library[], name: string) {
  const matches = libraries.filter(library => library.name === name)
  if (matches.length !== 1) throw new RequestError(409, `当前空间需有一份名称唯一且可访问的「${name}」知识库`)
  return matches[0].id
}

export async function readAnswer(response: Response, onEvent?: (event: any) => void) {
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader()
  if (!reader) throw new Error('问答接口没有返回数据流')
  let buffer = ''
  let output = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += value
      let boundary: RegExpExecArray | null
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        const frame = buffer.slice(0, boundary.index)
        buffer = buffer.slice(boundary.index + boundary[0].length)
        const payload = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
        if (!payload) continue
        const event = JSON.parse(payload)
        onEvent?.(event)
        if (event.response_type === 'answer' && typeof event.content === 'string') {
          output = event.data?.replace ? event.content : output + event.content
        } else if (event.response_type === 'complete') {
          return event.data?.final_content || output
        } else if (event.response_type === 'error' || event.response_type === 'stop') {
          throw new Error('WeKnora 问答未完成')
        }
      }
    }
    throw new Error('WeKnora 问答流中断或超时')
  } finally {
    await reader.cancel().catch(() => {})
  }
}
