import { PlaybackUnavailable } from '../errors.js'
/**
 * Proves an audio URL really answers with audio before we tell the browser to use it, by asking for its first two bytes.
 * Nothing is forwarded: the check is a throw-away request and the browser later fetches the file itself.
 */
export async function probeAudio(url: string, timeoutMs = 12000): Promise<{ mime: string; bytes: number; cors: boolean; total?: number; seekable: boolean; ms: number }> {
  const t0 = Date.now()   // the Origin header below is sent because storage hosts only add CORS headers when asked from an origin, as a browser does
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const r = await fetch(url, { headers: { range: 'bytes=0-1', 'user-agent': 'VeloraBackend/0.1', origin: 'https://veloramusic.vercel.app' }, signal: ctl.signal, redirect: 'follow' })
    const mime = r.headers.get('content-type') ?? ''
    const buf = r.ok ? new Uint8Array(await r.arrayBuffer()) : new Uint8Array()
    await r.body?.cancel().catch(() => {})
    if (!r.ok) throw new PlaybackUnavailable(`audio host answered ${r.status}`)
    if (!/^audio\/|octet-stream|mpeg|mp4|ogg/i.test(mime)) throw new PlaybackUnavailable(`audio host sent ${mime || 'no content type'}`)
    if (!buf.length) throw new PlaybackUnavailable('audio host sent no data')
    const total = Number(/\/(\d+)$/.exec(r.headers.get('content-range') ?? '')?.[1]) || undefined
    return { mime, bytes: buf.length, cors: !!r.headers.get('access-control-allow-origin'), total, seekable: r.status === 206 || /bytes/i.test(r.headers.get('accept-ranges') ?? ''), ms: Date.now() - t0 }
  } catch (e) {
    if (e instanceof PlaybackUnavailable) throw e
    throw new PlaybackUnavailable((e as Error).name === 'AbortError' ? 'audio host timed out' : 'audio host unreachable')
  } finally { clearTimeout(t) }
}
