import type { Config } from '../config.js'
import type { Album, Artist, Provider, Track } from '../types.js'
import { getJson } from '../http.js'
import { PlaybackUnavailable } from '../errors.js'
import { probeAudio } from './verify.js'

const best = (a?: Record<string, string>) => a?.['480x480'] ?? a?.['1000x1000'] ?? a?.['150x150']
export function audius(cfg: Config): Provider {
  const base = cfg.audiusBase, app = encodeURIComponent(cfg.appName)
  const u = (path: string, q: Record<string, string | number> = {}) => { const x = new URL(base + path); for (const [k, v] of Object.entries(q)) x.searchParams.set(k, String(v)); x.searchParams.set('app_name', cfg.appName); return x }
  const map = (t: any): Track => ({ id: 'audius:' + t.id, provider: 'audius', ref: t.id, title: t.title, artist: t.user?.name ?? 'Unknown artist', art: best(t.artwork), duration: t.duration ?? 0, album: undefined, playback: 'full' })
  const ok = (t: any) => t && t.is_streamable !== false && !t.is_delete && !t.is_unlisted
  const list = (j: any) => ((j?.data ?? []) as any[]).filter(ok).map(map)
  const mapAlbum = (p: any, tracks: Track[] = []): Album => ({ id: 'audius:' + p.id, provider: 'audius', title: p.playlist_name, artist: p.user?.name ?? 'Unknown artist', art: best(p.artwork), year: p.release_date ? new Date(p.release_date).getFullYear() : undefined, tracks })
  return {
    id: 'audius', label: 'Audius', configured: () => true, capabilities: ['search', 'suggest', 'trending', 'track', 'album', 'artist', 'related'],
    terms: 'Audius API terms and Open Music License (July 2025): free plan, credit the artists, tracks an artist opts out stay out of the API.',
    probe: async () => { await getJson(u('/tracks/trending', { limit: 1 }), { timeoutMs: 5000 }) },
    metadata: {
      search: async (q, o) => list(await getJson(u('/tracks/search', { query: q, limit: o.limit }), o)),
      suggest: async (q, o) => [...new Set(list(await getJson(u('/tracks/search', { query: q, limit: 8 }), o)).map((t) => t.title))].slice(0, 6),
      trending: async (o) => list(await getJson(u('/tracks/trending', { limit: o.limit, time: 'week' }), o)),
      track: async (ref, o) => { const j = await getJson(u('/tracks/' + encodeURIComponent(ref)), o); return ok(j.data) ? map(j.data) : null },
      artist: async (ref, o) => {
        const [a, t] = await Promise.all([getJson(u('/users/' + encodeURIComponent(ref)), o), getJson(u(`/users/${encodeURIComponent(ref)}/tracks`, { limit: 30 }), o)])
        if (!a.data) return null
        const art: Artist = { id: 'audius:' + ref, provider: 'audius', name: a.data.name, art: best(a.data.profile_picture), tracks: list(t) }; return art
      },
      album: async (ref, o) => { const j = await getJson(u('/playlists/' + encodeURIComponent(ref)), o); const p = j.data?.[0]; return p ? mapAlbum(p, list({ data: p.tracks ?? [] })) : null },
      // Audius has no "related" call, so recommendations are the artist's other tracks, then this week's trending in the same genre.
      related: async (ref, o) => {
        const t = (await getJson(u('/tracks/' + encodeURIComponent(ref)), o)).data; if (!t) return []
        const [mine, genre] = await Promise.all([
          getJson(u(`/users/${encodeURIComponent(t.user.id)}/tracks`, { limit: 10 }), o).then(list).catch(() => []),
          t.genre ? getJson(u('/tracks/trending', { limit: o.limit, genre: t.genre, time: 'week' }), o).then(list).catch(() => []) : Promise.resolve([]),
        ])
        const seen = new Set([ref]); return [...mine, ...genre].filter((x) => !seen.has(x.ref) && seen.add(x.ref)).slice(0, o.limit)
      },
    },
    playback: {
      async resolve(ref) {
        // The official stream endpoint redirects to a storage node; the browser follows it itself.
        const url = `${base}/tracks/${encodeURIComponent(ref)}/stream?app_name=${app}`
        const p = await probeAudio(url).catch((e) => { throw e instanceof PlaybackUnavailable ? e : new PlaybackUnavailable('audio host unreachable') })
        return { kind: 'audio', provider: 'audius', url, fullLength: true, verified: true, mime: p.mime, cors: p.cors, attribution: 'Streamed from Audius; credit the artist.' }
      },
    },
  }
}
/** Albums and artists matching a search, without tracks (open them for the track list). */
export async function audiusCollections(cfg: Config, q: string, limit: number): Promise<{ albums: Album[]; artists: Artist[] }> {
  const x = (path: string) => { const v = new URL(cfg.audiusBase + path); v.searchParams.set('query', q); v.searchParams.set('limit', String(limit)); v.searchParams.set('app_name', cfg.appName); return v }
  const [pl, us] = await Promise.all([getJson(x('/playlists/search')).catch(() => ({ data: [] })), getJson(x('/users/search')).catch(() => ({ data: [] }))])
  return {
    albums: (pl.data ?? []).filter((p: any) => !p.is_delete && !p.is_private).map((p: any): Album => ({ id: 'audius:' + p.id, provider: 'audius', title: p.playlist_name, artist: p.user?.name ?? '', art: best(p.artwork), tracks: [] })),
    artists: (us.data ?? []).map((a: any): Artist => ({ id: 'audius:' + a.id, provider: 'audius', name: a.name, art: best(a.profile_picture), tracks: [] })),
  }
}
