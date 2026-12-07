import type { ReviewHistoryOutcome } from './technicalReviewHistory'

export type PendingReviewOutcome = {
  id: string
  owner: string
  customerKey: string | null
  title: string
  outcome: ReviewHistoryOutcome
}

async function openOutbox() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('weknora-technical-review-outbox', 1)
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('outcomes', { keyPath: ['owner', 'id'] })
      store.createIndex('owner', 'owner')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function accessOutbox<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  const database = await openOutbox()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction('outcomes', mode)
      const request = operation(transaction.objectStore('outcomes'))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    database.close()
  }
}

export function queueReviewOutcome(record: PendingReviewOutcome) {
  // Persist the same JSON representation that is sent to the history API.
  const payload: PendingReviewOutcome = JSON.parse(JSON.stringify(record))
  return accessOutbox('readwrite', store => store.put(payload))
}

export function removeQueuedReviewOutcome(record: PendingReviewOutcome) {
  return accessOutbox('readwrite', store => store.delete([record.owner, record.id]))
}

export function listQueuedReviewOutcomes(owner: string): Promise<PendingReviewOutcome[]> {
  return accessOutbox('readonly', store => store.index('owner').getAll(owner))
}
