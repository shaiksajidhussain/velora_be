import type { Config } from '../config.js'
import type { Provider, Track } from '../types.js'
import { HttpError, NotConfigured, PlaybackUnavailable, QuotaError } from '../errors.js'
import { judgeRecording } from '../match.js'
import { Cache } from '../cache.js'

const SEARCH_LIMIT = 100, UNIT_LIMIT = 10_000, SAFETY = 5
const pacificDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(d)
const seconds = (iso: string) => { const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso) ?? []; return +(m[1] ?? 0) * 86400 + +(m[2] ?? 0) * 3600 + +(m[3] ?? 0) * 60 + +(m[4] ?? 0) }
const clean = (s: string) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const best = (t?: Record<string, { url: string }>) => t?.high?.url ?? t?.medium?.url ?? t?.default?.url
const regionOk = (v: any, region: string) => { const r = v.contentDetails?.regionRestriction; if (!r) return true; if (r.blocked?.includes(region)) return false; return !(r.allowed && !r.allowed.includes(region)) }

/**
 * YouTube through the official Data API v3 only. It supplies metadata and tells us whether a video may be embedded; the only way to
 * hear it is YouTube's own visible player (`embed`), which the web app renders. The key stays here and is never sent to a client.
 */
type AlternativeQuery = { title: string; artist: string; duration: number; exclude: string[] }
export function youtube(cfg: Config): Provider & { quota: () => object; alternatives: (s: AlternativeQuery, region: string, limit?: number) => Promise<Track[]> } {
  const ledger = { day: pacificDay(), search: 0, units: 0, blocked: '' }
  const roll = () => { const d = pacificDay(); if (d !== ledger.day) { ledger.day = d; ledger.search = 0; ledger.units = 0; ledger.blocked = '' } }
  const cache = new Cache(500)
  async function call(path: string, params: Record<string, string>, cost: number, search = false): Promise<any> {
    if (!cfg.youtubeKey) throw new NotConfigured('YouTube needs YOUTUBE_API_KEY')
    roll()
    if (ledger.blocked === ledger.day || (search && ledger.search >= SEARCH_LIMIT - SAFETY) || ledger.units + cost > UNIT_LIMIT) throw new QuotaError('YouTube daily quota used up')
    const u = new URL(`${cfg.youtubeBase}/${path}`); for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v); u.searchParams.set('key', cfg.youtubeKey)
    const r = await fetch(u).catch(() => { throw new HttpError(502, 'upstream', 'YouTube unreachable') })
    ledger.units += cost; if (search) ledger.search++
    if (r.status === 403 || r.status === 429) {
      const j = (await r.json().catch(() => ({}))) as any
      if (j.error?.errors?.some((e: any) => /quota|rateLimit/i.test(e.reason ?? ''))) { ledger.blocked = ledger.day; throw new QuotaError('YouTube daily quota used up') }
      throw new HttpError(502, 'upstream', 'YouTube refused the request (check the key and its restrictions)')
    }
    if (!r.ok) throw new HttpError(502, 'upstream', `YouTube answered ${r.status}`)
    return r.json()
  }
  const map = (v: any): Track => ({ id: 'youtube:' + v.id, provider: 'youtube', ref: v.id, title: clean(v.snippet.title), artist: clean(v.snippet.channelTitle).replace(/ - Topic$/, '').replace(/VEVO$/i, ''), art: best(v.snippet.thumbnails), duration: seconds(v.contentDetails?.duration ?? ''), playback: 'embed' })
  const playable = (v: any, region: string) => v.status?.embeddable !== false && v.status?.privacyStatus !== 'private' && regionOk(v, region)
  async function details(ids: string[], region: string): Promise<Track[]> {
    if (!ids.length) return []
    const j = await call('videos', { part: 'snippet,contentDetails,status', id: ids.join(','), maxResults: '50' }, 1)
    return (j.items ?? []).filter((v: any) => playable(v, region)).map(map).filter((t: Track) => t.duration >= 30 && t.duration <= 3 * 3600)
  }
  const search = (q: string, region: string, limit = 15) => cache.wrap(`s|${region}|${q.toLowerCase()}`, 6 * 3600e3, async () => {
    const j = await call('search', { part: 'snippet', type: 'video', videoCategoryId: '10', videoEmbeddable: 'true', videoSyndicated: 'true', maxResults: String(Math.min(limit, 25)), q, regionCode: region, safeSearch: 'none' }, 100, true)
    return details((j.items ?? []).map((x: any) => x.id?.videoId).filter(Boolean), region)
  })
  return {
    id: 'youtube', label: 'YouTube', configured: () => !!cfg.youtubeKey, needs: 'YOUTUBE_API_KEY', capabilities: ['search', 'trending', 'track'],
    terms: 'YouTube API Services Terms: official API only, quota-limited (10,000 units/day, search 100 units); playback only in YouTube\'s own visible player, no audio-only or background play; data may be cached up to 30 days.',
    quota: () => { roll(); return { ...ledger, searchLimit: SEARCH_LIMIT, unitLimit: UNIT_LIMIT, exhausted: ledger.blocked === ledger.day || ledger.search >= SEARCH_LIMIT - SAFETY } },
    metadata: {
      search: (q, o) => search(q, o.region, o.limit),
      trending: (o) => cache.wrap(`t|${o.region}`, 6 * 3600e3, async () => {
        const j = await call('videos', { part: 'snippet,contentDetails,status', chart: 'mostPopular', videoCategoryId: '10', regionCode: o.region, maxResults: String(Math.min(o.limit, 40)) }, 1)
        return (j.items ?? []).filter((v: any) => playable(v, o.region)).map(map)
      }),
      track: async (ref, o) => (await details([ref], o.region))[0] ?? null,
    },
    playback: {
      // One unit: is this video still embeddable here? Never hands out anything but the video id.
      resolve: (ref, o) => cache.wrap(`p|${o.region}|${ref}`, 3600e3, async () => {
        const j = await call('videos', { part: 'status,contentDetails', id: ref }, 1); const v = j.items?.[0]
        if (!v) throw new PlaybackUnavailable('this video no longer exists')
        if (!playable(v, o.region)) throw new PlaybackUnavailable('the owner does not allow this video to be played outside YouTube here')
        return { kind: 'embed' as const, provider: 'youtube', videoId: ref, fullLength: true as const, note: 'Plays in YouTube\'s own visible player only: video must stay on screen, no background playback.' }
      }),
    },
    alternatives: async (s, region, limit = 5) => {
      const items = await search(`${s.title} ${s.artist.split(',')[0]}`.slice(0, 100), region)
      const skip = new Set(s.exclude)
      return items.map((t) => ({ t, v: judgeRecording(s, { id: t.ref, title: t.title + (t.album ? ` (${t.album})` : ''), artist: t.artist, duration: t.duration }) }))
        .filter((x) => !skip.has(x.t.ref) && x.v.ok).sort((a, b) => b.v.score - a.v.score).slice(0, limit).map((x) => x.t)
    },
  }
}
