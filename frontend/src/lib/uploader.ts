import { api } from './api'

/**
 * Uploads thousands of photos straight to S3/R2 with presigned URLs.
 * Files are requested in batches of 50 and PUT 4 at a time with retries.
 * Finished files are confirmed within seconds, so one slow file never holds back the rest,
 * and a refresh mid-upload keeps everything that already arrived.
 * (An upload that reached storage is processed even if it was never confirmed: its S3 event starts it.)
 * Each run is recorded as an upload session: what was tried, what arrived or failed, and when it ended.
 */

export const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp']
const BATCH = 50
const CONCURRENCY = 4
const RETRIES = 2
/** A PUT that sends no bytes for this long is treated as stalled, aborted and retried. */
const STALL_MS = 45_000
/** Confirm finished files once this many are waiting, or after CONFIRM_DELAY_MS. */
const CONFIRM_EVERY = 10
const CONFIRM_DELAY_MS = 2_000

type Target = { photo_id: number; filename: string; url: string; content_type: string }

export interface UploadProgress {
  total: number
  done: number
  failed: number
  bytesTotal: number
  bytesDone: number
}

export interface UploadHandle {
  promise: Promise<UploadProgress>
  cancel: () => void
}

export function contentTypeFor(file: File): string {
  if (ACCEPTED.includes(file.type)) return file.type
  const ext = file.name.split('.').pop()?.toLowerCase()
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
  if (ext === 'png') return 'image/png'
  if (ext === 'webp') return 'image/webp'
  return ''
}

function put(url: string, file: File, type: string, onBytes: (n: number) => void, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    let sent = 0
    let stalled = false
    let watchdog = 0
    // Restarted on every progress event: only a connection that stops moving is cut off, not a slow one.
    const arm = () => {
      clearTimeout(watchdog)
      watchdog = window.setTimeout(() => {
        stalled = true
        xhr.abort()
      }, STALL_MS)
    }
    const fail = (err: Error) => {
      clearTimeout(watchdog)
      onBytes(-sent)
      reject(err)
    }
    const onAbort = () => xhr.abort()
    xhr.open('PUT', url)
    xhr.setRequestHeader('Content-Type', type)
    xhr.upload.onprogress = (e) => {
      arm()
      onBytes(e.loaded - sent)
      sent = e.loaded
    }
    xhr.onload = () => {
      signal.removeEventListener('abort', onAbort)
      if (xhr.status >= 200 && xhr.status < 300) {
        clearTimeout(watchdog)
        resolve()
      } else fail(new Error(`HTTP ${xhr.status}`))
    }
    xhr.onerror = () => fail(new Error('Network error'))
    // A stall is retried like a network error; only the user's cancel stops the upload.
    xhr.onabort = () => fail(stalled ? new Error('Upload stalled') : new DOMException('Aborted', 'AbortError'))
    signal.addEventListener('abort', onAbort, { once: true })
    arm()
    xhr.send(file)
  })
}

export function startUpload(
  bucketId: number,
  files: File[],
  onProgress: (p: UploadProgress) => void,
  skipped = 0,
): UploadHandle {
  const controller = new AbortController()
  const p: UploadProgress = {
    total: files.length,
    done: 0,
    failed: 0,
    bytesTotal: files.reduce((s, f) => s + f.size, 0),
    bytesDone: 0,
  }
  let frame = 0
  const emit = () => {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      onProgress({ ...p })
    })
  }

  async function uploadOne(t: Target, file: File): Promise<boolean> {
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      try {
        await put(t.url, file, t.content_type, (n) => ((p.bytesDone += n), emit()), controller.signal)
        return true
      } catch (e) {
        if ((e as Error).name === 'AbortError') throw e
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)))
      }
    }
    return false
  }

  // Confirmations go out in small groups, one request at a time, while uploads continue.
  let waiting: number[] = []
  let confirmTimer = 0
  let confirmChain: Promise<void> = Promise.resolve()
  const flushConfirm = () => {
    clearTimeout(confirmTimer)
    confirmTimer = 0
    if (!waiting.length) return confirmChain
    const ids = waiting
    waiting = []
    confirmChain = confirmChain.then(() =>
      api(`/api/me/buckets/${bucketId}/uploads/complete`, { body: { photo_ids: ids } }).then(
        () => undefined,
        // A failed confirm is not lost: the S3 upload event starts processing anyway.
        () => undefined,
      ),
    )
    return confirmChain
  }
  const confirm = (id: number) => {
    waiting.push(id)
    if (waiting.length >= CONFIRM_EVERY) void flushConfirm()
    else if (!confirmTimer) confirmTimer = window.setTimeout(() => void flushConfirm(), CONFIRM_DELAY_MS)
  }

  // Recording the session is best effort: a failure here must never stop the upload itself.
  let sessionId: number | null = null
  const finishSession = (error: unknown) => {
    if (sessionId === null) return
    const cancelled = (error as Error | null)?.name === 'AbortError'
    void api(`/api/me/upload-sessions/${sessionId}/finish`, {
      body: {
        uploaded_count: p.done,
        upload_failed_count: p.failed,
        cancelled,
        error: error && !cancelled ? String((error as Error).message ?? error).slice(0, 500) : null,
      },
    }).catch(() => undefined)
  }

  const promise = (async () => {
    try {
      sessionId = (
        await api<{ id: number }>(`/api/me/buckets/${bucketId}/upload-sessions`, {
          body: { files_total: files.length, skipped_count: skipped, bytes_total: p.bytesTotal },
          signal: controller.signal,
        })
      ).id
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e
    }
    let failure: unknown = null
    try {
      await uploadAll()
    } catch (e) {
      failure = e
      throw e
    } finally {
      finishSession(failure ?? (controller.signal.aborted ? new DOMException('Aborted', 'AbortError') : null))
    }
    onProgress({ ...p })
    return p
  })()

  async function uploadAll() {
    for (let i = 0; i < files.length; i += BATCH) {
      if (controller.signal.aborted) break
      const batch = files.slice(i, i + BATCH)
      const targets = await api<Target[]>(`/api/me/buckets/${bucketId}/uploads`, {
        body: {
          files: batch.map((f) => ({ filename: f.name, content_type: contentTypeFor(f), size: f.size })),
          session_id: sessionId,
        },
        signal: controller.signal,
      })
      let next = 0
      const lane = async () => {
        while (next < targets.length && !controller.signal.aborted) {
          const idx = next++
          if (await uploadOne(targets[idx], batch[idx])) {
            confirm(targets[idx].photo_id)
            p.done++
          } else {
            p.failed++
          }
          emit()
        }
      }
      try {
        await Promise.all(Array.from({ length: CONCURRENCY }, lane))
      } finally {
        await flushConfirm()
      }
    }
  }

  return { promise, cancel: () => controller.abort() }
}

/** Collect image files from a drop, walking into dropped folders. */
export async function filesFromDrop(dt: DataTransfer): Promise<File[]> {
  const entries = Array.from(dt.items)
    .map((i) => i.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => Boolean(e))
  if (!entries.length) return Array.from(dt.files)
  const out: File[] = []
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      out.push(await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej)))
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader()
      // readEntries returns at most ~100 per call; keep reading until empty.
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej))
        if (!batch.length) break
        for (const e of batch) await walk(e)
      }
    }
  }
  for (const e of entries) await walk(e)
  return out
}
