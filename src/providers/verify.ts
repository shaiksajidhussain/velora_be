import { PlaybackUnavailable } from '../errors.js'
/**
 * Proves an audio URL really answers with audio before we tell the browser to use it, by asking for its first two bytes.
 * Nothing is forwarded: the check is a throw-away request and the browser later fetches the file itself.
 */
export async function probeAudio(url: string, timeoutMs = 12000): Promise<{ mime: string; bytes: number }> {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const r = await fetch(url, { headers: { range: 'bytes=0-1', 'user-agent': 'VeloraBackend/0.1' }, signal: ctl.signal, redirect: 'follow' })
    const mime = r.headers.get('content-type') ?? ''
    const buf = r.ok ? new Uint8Array(await r.arrayBuffer()) : new Uint8Array()
    await r.body?.cancel().catch(() => {})
    if (!r.ok) throw new PlaybackUnavailable(`audio host answered ${r.status}`)
    if (!/^audio\/|octet-stream|mpeg|mp4|ogg/i.test(mime)) throw new PlaybackUnavailable(`audio host sent ${mime || 'no content type'}`)
    if (!buf.length) throw new PlaybackUnavailable('audio host sent no data')
    return { mime, bytes: buf.length }
  } catch (e) {
    if (e instanceof PlaybackUnavailable) throw e
    throw new PlaybackUnavailable((e as Error).name === 'AbortError' ? 'audio host timed out' : 'audio host unreachable')
  } finally { clearTimeout(t) }
}
