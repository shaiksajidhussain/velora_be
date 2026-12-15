import { HttpError } from './errors.js'
const UA = 'VeloraBackend/0.1 (+local development)'
/** GET JSON with a timeout and one retry on transient failures. */
export async function getJson<T = any>(url: string | URL, o: { timeoutMs?: number; signal?: AbortSignal; headers?: Record<string, string> } = {}): Promise<T> {
  let last: unknown
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), o.timeoutMs ?? 8000)
    o.signal?.addEventListener('abort', () => ctl.abort(), { once: true })
    try {
      const r = await fetch(url, { signal: ctl.signal, headers: { 'user-agent': UA, accept: 'application/json', ...o.headers } })
      if (r.status === 404) throw new HttpError(404, 'not-found')
      if (r.status === 429) throw new HttpError(429, 'quota', 'provider rate limit')
      if (r.status >= 500) { last = new HttpError(502, 'upstream', `provider answered ${r.status}`); continue }
      if (!r.ok) throw new HttpError(502, 'upstream', `provider answered ${r.status}`)
      const text = await r.text()
      try { return JSON.parse(text) as T } catch { throw new HttpError(502, 'upstream', 'provider sent unreadable data') }
    } catch (e) {
      if (e instanceof HttpError && e.status !== 502) throw e
      last = e instanceof HttpError ? e : new HttpError(502, 'upstream', (e as Error).name === 'AbortError' ? 'provider timed out' : 'provider unreachable')
    } finally { clearTimeout(t) }
  }
  throw last
}
