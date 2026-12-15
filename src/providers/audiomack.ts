import { randomUUID } from 'node:crypto'
import type { Config } from '../config.js'
import type { Album, Artist, Playlist, Provider, Track } from '../types.js'
import { HttpError, NotConfigured, PlaybackUnavailable, QuotaError } from '../errors.js'
import { oauthSign } from '../oauth1.js'
import { probeAudio } from './verify.js'

/**
 * Audiomack, through its documented Data API (https://audiomack.com/data-api/docs): OAuth 1.0a signed requests with a consumer key and
 * secret that Audiomack issues to VELORA. Credentials live only in the backend environment. Audio comes from `POST /music/:id/play`,
 * which returns a signed stream link that is valid for about 10 seconds, so it is requested just before playback and never cached.
 * The browser fetches the audio from Audiomack's own host; nothing is proxied.
 */
const UA = 'VeloraBackend/0.1 (+local development)'
export const STREAM_TTL_SEC = 10

export function audiomackClient(cfg: Config, fetcher: typeof fetch = fetch) {
  const session = randomUUID()   // identifies this backend's plays in Audiomack's play statistics; carries no personal data
  const ready = () => !!(cfg.audiomackKey && cfg.audiomackSecret)
  async function call(method: 'GET' | 'POST', path: string, q: Record<string, string | number | undefined> = {}, o: { signal?: AbortSignal; timeoutMs?: number; absolute?: boolean } = {}): Promise<any> {
    if (!ready()) throw new NotConfigured('Audiomack needs AUDIOMACK_CONSUMER_KEY and AUDIOMACK_CONSUMER_SECRET')
    const url = new URL(o.absolute ? new URL(cfg.audiomackBase).origin + path : cfg.audiomackBase.replace(/\/$/, '') + path)
    const params: Record<string, string> = {}; for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') params[k] = String(v)
    // GET: parameters in the query string. POST: in a form body. Both are covered by the signature.
    if (method === 'GET') for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
    const { header } = oauthSign({ method, url: url.toString(), params: method === 'POST' ? params : undefined, consumerKey: cfg.audiomackKey!, consumerSecret: cfg.audiomackSecret! })
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), o.timeoutMs ?? 8000); o.signal?.addEventListener('abort', () => ctl.abort(), { once: true })
    try {
      const r = await fetcher(url, { method, signal: ctl.signal, headers: { authorization: header, 'user-agent': UA, accept: 'application/json', ...(method === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: method === 'POST' ? new URLSearchParams(params).toString() : undefined })
      if (r.status === 404) throw new HttpError(404, 'not-found')
      if (r.status === 429) throw new QuotaError('Audiomack rate limit')
      if (r.status === 401 || r.status === 403) throw new HttpError(r.status === 401 ? 502 : 404, r.status === 401 ? 'upstream' : 'unavailable', r.status === 401 ? 'Audiomack rejected the consumer key (check AUDIOMACK_CONSUMER_KEY/SECRET)' : 'Audiomack will not play this item')
      if (!r.ok) throw new HttpError(502, 'upstream', `Audiomack answered ${r.status}`)
      const text = await r.text(); try { return JSON.parse(text) } catch { throw new HttpError(502, 'upstream', 'Audiomack sent unreadable data') }
    } catch (e) {
      if (e instanceof HttpError) throw e
      throw new HttpError(502, 'upstream', (e as Error).name === 'AbortError' ? 'Audiomack timed out' : 'Audiomack unreachable')
    } finally { clearTimeout(t) }
  }
  const rows = (j: any): any[] => Array.isArray(j) ? j : Array.isArray(j?.results) ? j.results : Array.isArray(j?.data) ? j.data : []
  const one = (j: any) => (j && typeof j === 'object' && !Array.isArray(j) && j.results && !Array.isArray(j.results) ? j.results : j)
  const num = (v: unknown) => { const n = typeof v === 'string' && /^\d+:\d+$/.test(v) ? v.split(':').reduce((a, b) => a * 60 + Number(b), 0) : Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : 0 }
  const name = (m: any) => String(m?.artist ?? m?.uploader?.name ?? 'Unknown artist')
  const track = (m: any): Track => ({ id: 'audiomack:' + m.id, provider: 'audiomack', ref: String(m.id), title: String(m.title ?? ''), artist: name(m), album: typeof m.album === 'string' && m.album ? m.album : undefined, art: m.image || m.image_base, duration: num(m.duration), explicit: undefined, year: m.released ? new Date(m.released * (String(m.released).length <= 10 ? 1000 : 1)).getFullYear() || undefined : undefined, label: m.uploader?.label || undefined, playback: 'full' })
  const isSong = (m: any) => m && m.id != null && (!m.type || m.type === 'song') && m.status !== 'unplayable' && m.live !== false
  const songs = (j: any) => rows(j).filter(isSong).map(track)
  const album = (m: any): Album => ({ id: 'audiomack:' + m.id, provider: 'audiomack', title: String(m.title ?? ''), artist: name(m), art: m.image, year: m.released ? new Date(m.released * (String(m.released).length <= 10 ? 1000 : 1)).getFullYear() || undefined : undefined, tracks: ((m.tracks ?? []) as any[]).filter(isSong).map(track) })
  const artist = (m: any): Artist => ({ id: 'audiomack:' + (m.url_slug ?? m.id), provider: 'audiomack', name: String(m.name ?? ''), art: m.image, tracks: [] })
  const playlist = (m: any): Playlist => ({ id: 'audiomack:' + m.id, provider: 'audiomack', title: String(m.title ?? ''), art: m.image, subtitle: m.artist?.name ?? m.track_count ? `${m.track_count} songs` : undefined, tracks: ((m.tracks ?? []) as any[]).filter(isSong).map(track) })

  let transport: { cors: boolean; seekable: boolean } | null = null   // learned once from the first real stream, so playback does not pay for a probe every time
  return {
    ready, call, rows, one, track, songs, album, artist, playlist, name, num,
    search: (q: string, limit: number, show = 'songs', signal?: AbortSignal) => call('GET', '/search', { q, show, limit, sort: 'relevance' }, { signal }),
    /** A fresh signed stream link. `hq` asks for the highest quality; if Audiomack will not give that, the normal quality is used. */
    async streamUrl(id: string, o: { hq?: boolean; signal?: AbortSignal } = {}): Promise<{ url: string; hq: boolean }> {
      const play = (hq: boolean) => call('POST', `/music/${encodeURIComponent(id)}/play`, { session, hq: hq ? 1 : undefined }, { signal: o.signal })
      let hq = o.hq !== false, j: any
      try { j = await play(hq) } catch (e) { if (hq && e instanceof HttpError && e.status !== 429) { hq = false; j = await play(false) } else throw e }
      const url = typeof j === 'string' ? j : j?.url ?? j?.streaming_url
      if (typeof url !== 'string' || !(cfg.audiomackBase.startsWith('http://') ? /^https?:\/\// : /^https:\/\//).test(url)) throw new PlaybackUnavailable('Audiomack returned no stream for this track')
      return { url, hq }
    },
    async transportOf(url: string) { if (!transport) { try { const p = await probeAudio(url); transport = { cors: p.cors, seekable: p.seekable } } catch { return { cors: false, seekable: true } } } return transport },
  }
}
export type AudiomackClient = ReturnType<typeof audiomackClient>

export function audiomack(cfg: Config, client: AudiomackClient = audiomackClient(cfg)): Provider {
  const c = client
  return {
    id: 'audiomack', label: 'Audiomack', configured: c.ready, needs: 'AUDIOMACK_CONSUMER_KEY and AUDIOMACK_CONSUMER_SECRET', expiringUrls: true,
    capabilities: ['search', 'suggest', 'trending', 'track', 'album', 'artist', 'playlist'],
    terms: 'Audiomack Data API (OAuth 1.0a, consumer key issued by Audiomack). Stream links last about 10 seconds and are requested just before playback; play statistics need a session id.',
    probe: async () => { await c.call('GET', '/music/trending', { limit: 1 }, { timeoutMs: 5000 }) },
    metadata: {
      search: async (q, o) => c.songs(await c.search(q, o.limit, 'songs', o.signal)),
      suggest: async (q, o) => {
        const j = await c.call('GET', '/search_autosuggest', { q }, { signal: o.signal, absolute: true }).catch((e) => { if (e instanceof HttpError && e.status === 404) return c.call('GET', '/search_autosuggest', { q }, { signal: o.signal }); throw e })
        return c.rows(j).map((x: any) => (typeof x === 'string' ? x : x?.title ?? x?.name ?? x?.text ?? x?.q)).filter((x: unknown): x is string => typeof x === 'string' && !!x).slice(0, 8)
      },
      trending: async (o) => c.songs(await c.call('GET', '/music/trending', { limit: o.limit }, o)),
      track: async (ref, o) => { const m = c.one(await c.call('GET', `/music/${encodeURIComponent(ref)}`, {}, o)); return isSongLike(m) ? c.track(m) : null },
      album: async (ref, o) => { const m = c.one(await c.call('GET', `/music/${encodeURIComponent(ref)}`, {}, o)); return m?.id != null ? c.album(m) : null },
      artist: async (ref, o) => {
        const m = c.one(await c.call('GET', `/artist/${encodeURIComponent(ref)}`, {}, o)); if (m?.id == null) return null
        const up = await c.call('GET', `/artist/${encodeURIComponent(ref)}/uploads`, { limit: 30 }, o).catch(() => null)
        return { ...c.artist(m), tracks: up ? c.songs(up) : [] }
      },
      playlist: async (ref, o) => { const m = c.one(await c.call('GET', `/playlist/${encodeURIComponent(ref)}`, {}, o)); return m?.id != null ? c.playlist(m) : null },
    },
    playback: {
      async resolve(ref) {
        const { url, hq } = await c.streamUrl(ref)
        const t = await c.transportOf(url)
        return { kind: 'audio', provider: 'audiomack', url, fullLength: true, verified: true, cors: t.cors, seekable: t.seekable, expiresInSec: STREAM_TTL_SEC, attribution: `Audiomack${hq ? ' (high quality)' : ''}` }
      },
    },
  }
  function isSongLike(m: any) { return m && m.id != null && (!m.type || m.type === 'song') }
}

/** Albums, artists and playlists for a search (Audiomack search takes one `show` type at a time). */
export async function audiomackCollections(cfg: Config, q: string, limit: number, client: AudiomackClient = audiomackClient(cfg)) {
  const [a, r] = await Promise.all([client.search(q, limit, 'albums').catch(() => null), client.search(q, limit, 'artists').catch(() => null)])
  return { albums: a ? client.rows(a).filter((m: any) => m?.id != null).map(client.album) : [], artists: r ? client.rows(r).filter((m: any) => m?.id != null).map(client.artist) : [], playlists: [] as Playlist[] }
}
