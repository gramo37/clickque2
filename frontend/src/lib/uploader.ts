import { api, ApiError } from './api'

/**
 * Uploads thousands of photos straight to Cloudflare R2 with presigned URLs.
 * Upload links are requested 50 at a time, ahead of need, and files are PUT 4 at a time from one queue,
 * so a slow file only ever occupies its own lane: the other lanes keep going, across batch boundaries.
 * A file whose connection crawls far below the speed of the others is aborted and retried.
 * Finished files are confirmed within seconds,
 * and a refresh mid-upload keeps everything that already arrived.
 * The confirm is what queues a photo for processing. One that never arrives (tab closed) is picked up by
 * the backend's scheduled sweep once the upload is 15 minutes old.
 * Each run is recorded as an upload session: what was tried, what arrived or failed, and when it ended.
 */

export const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp']
const BATCH = 50
const CONCURRENCY = 4
const RETRIES = 2
/** A PUT that sends no bytes for this long is treated as stalled, aborted and retried. */
const STALL_MS = 45_000
/**
 * A PUT that, over the last SLOW_WINDOW_MS, sent less than SLOW_FRACTION of the typical speed of the
 * files that finished is on a bad connection: abort it and retry on a new one. Compared with the others,
 * not a fixed speed, so a venue's slow wifi never triggers it, only one connection lagging behind the rest.
 */
const SLOW_WINDOW_MS = 30_000
const SLOW_FRACTION = 0.1
const SLOW_CHECK_MS = 5_000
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

function put(
  url: string,
  file: File,
  type: string,
  onBytes: (n: number) => void,
  signal: AbortSignal,
  typicalRate: () => number | null,
) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    let sent = 0
    let stalled = false
    let watchdog = 0
    // Bytes sent over time, to measure this file's recent speed.
    const started = performance.now()
    const samples: [number, number][] = [[started, 0]]
    const slowCheck = window.setInterval(() => {
      const now = performance.now()
      samples.push([now, sent])
      while (samples.length > 1 && samples[1][0] <= now - SLOW_WINDOW_MS) samples.shift()
      const typical = typicalRate()
      if (typical === null || now - started < SLOW_WINDOW_MS || sent >= file.size) return
      const [t0, b0] = samples[0]
      if ((sent - b0) / (now - t0) < typical * SLOW_FRACTION) {
        stalled = true
        xhr.abort()
      }
    }, SLOW_CHECK_MS)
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
      clearInterval(slowCheck)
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
        clearInterval(slowCheck)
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

  // Speeds (bytes per ms) of recently finished files; their median is the "typical" speed.
  const rates: number[] = []
  const typicalRate = () => {
    if (rates.length < 4) return null
    const sorted = [...rates].sort((a, b) => a - b)
    return sorted[Math.floor(sorted.length / 2)]
  }

  async function uploadOne(t: Target, file: File): Promise<boolean> {
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      try {
        const began = performance.now()
        await put(t.url, file, t.content_type, (n) => ((p.bytesDone += n), emit()), controller.signal, typicalRate)
        rates.push(file.size / Math.max(1, performance.now() - began))
        if (rates.length > 20) rates.shift()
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
        // A failed confirm is not lost: the backend's sweep queues the photo later.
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
      // 403: the plan has no room for this upload, so stop before sending anything.
      if ((e as Error).name === 'AbortError' || (e instanceof ApiError && e.status === 403)) throw e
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
    // One queue for the whole upload. The next batch of links is fetched while the queue still has
    // work, so lanes never wait at a batch boundary, and a slow file never holds the others back.
    const queue: { target: Target; file: File }[] = []
    let requested = 0
    let fetching: Promise<void> | null = null
    let fetchError: unknown = null
    const fetchMore = () => {
      if (fetching || fetchError || requested >= files.length) return
      const start = requested
      const batch = files.slice(start, start + BATCH)
      fetching = api<Target[]>(`/api/me/buckets/${bucketId}/uploads`, {
        body: {
          files: batch.map((f) => ({ filename: f.name, content_type: contentTypeFor(f), size: f.size })),
          session_id: sessionId,
        },
        signal: controller.signal,
      })
        .then(
          (targets) => {
            requested = start + batch.length
            targets.forEach((target, i) => queue.push({ target, file: batch[i] }))
          },
          (e) => {
            fetchError = e
          },
        )
        .finally(() => {
          fetching = null
        })
    }
    const take = async () => {
      for (;;) {
        if (controller.signal.aborted) return null
        if (fetchError) throw fetchError
        if (queue.length < CONCURRENCY * 2) fetchMore()
        const job = queue.shift()
        if (job) return job
        if (!fetching) return null
        await fetching
      }
    }
    const lane = async () => {
      for (let job = await take(); job; job = await take()) {
        if (await uploadOne(job.target, job.file)) {
          confirm(job.target.photo_id)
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
