// Per tab, so signing in through another tab doesn't change its destination.
const key = 'weknora_insight_return'

function isInsightPath(path: string) {
  return /^\/ucip(?:[/?#]|$)/.test(path) && !/[\\\r\n]/.test(path)
}

export function rememberInsightEntry(path: string) {
  if (!isInsightPath(path)) return
  try {
    sessionStorage.setItem(key, path)
  } catch {
    // A disabled session store must not block the login redirect.
  }
}

export function takeLoginDestination() {
  try {
    const path = sessionStorage.getItem(key)
    sessionStorage.removeItem(key)
    if (path && isInsightPath(path)) return path
  } catch {
    // Fall back to the regular home page.
  }
  return '/platform/knowledge-bases'
}
