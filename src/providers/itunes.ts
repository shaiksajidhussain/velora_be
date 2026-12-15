import type { Config } from '../config.js'
import type { Album, Artist, Provider, Track } from '../types.js'
import { getJson } from '../http.js'
import { PlaybackUnavailable } from '../errors.js'
import { probeAudio } from './verify.js'

const art = (s?: string) => s?.replace(/\/\d+x\d+bb\./, '/600x600bb.')
const cc = (r: string) => (/^[A-Z]{2}$/.test(r) ? r : 'US')
/** Apple's iTunes Search API: a very large catalogue (Indian and international) with metadata and 30-second previews. Previews only, never full tracks. */
export function itunes(cfg: Config): Provider {
  const base = cfg.itunesBase
  const url = (path: string, q: Record<string, string | number>) => { const x = new URL(base + path); for (const [k, v] of Object.entries(q)) x.searchParams.set(k, String(v)); return x }
  const map = (t: any): Track => ({ id: 'itunes:' + t.trackId, provider: 'itunes', ref: String(t.trackId), title: t.trackName, artist: t.artistName, album: t.collectionName, art: art(t.artworkUrl100), duration: Math.round((t.trackTimeMillis ?? 0) / 1000), explicit: t.trackExplicitness === 'explicit', year: t.releaseDate ? new Date(t.releaseDate).getFullYear() : undefined, playback: 'preview' })
  const songs = (j: any) => ((j?.results ?? []) as any[]).filter((t) => t.kind === 'song' && t.previewUrl).map(map)
  return {
    id: 'itunes', label: 'Apple previews', configured: () => true, capabilities: ['search', 'suggest', 'track', 'album', 'artist', 'related'],
    terms: 'iTunes Search API: free, metadata and 30-second previews only. Previews may not be offered as full playback.',
    probe: async () => { await getJson(url('/search', { term: 'a', limit: 1, media: 'music' }), { timeoutMs: 5000 }) },
    metadata: {
      search: async (q, o) => songs(await getJson(url('/search', { term: q, media: 'music', entity: 'song', country: cc(o.region), limit: o.limit }), o)),
      suggest: async (q, o) => [...new Set<string>(((await getJson(url('/search', { term: q, media: 'music', entity: 'song', country: cc(o.region), limit: 10 }), o)).results ?? []).map((t: any) => String(t.trackName)))].slice(0, 6),
      track: async (ref, o) => songs(await getJson(url('/lookup', { id: ref, country: cc(o.region) }), o))[0] ?? null,
      album: async (ref, o) => {
        const j = await getJson(url('/lookup', { id: ref, entity: 'song', country: cc(o.region) }), o); const c = (j.results ?? []).find((r: any) => r.wrapperType === 'collection'); if (!c) return null
        const a: Album = { id: 'itunes:' + ref, provider: 'itunes', title: c.collectionName, artist: c.artistName, art: art(c.artworkUrl100), year: c.releaseDate ? new Date(c.releaseDate).getFullYear() : undefined, tracks: songs(j) }; return a
      },
      artist: async (ref, o) => {
        const j = await getJson(url('/lookup', { id: ref, entity: 'song', limit: 25, country: cc(o.region) }), o); const a = (j.results ?? []).find((r: any) => r.wrapperType === 'artist'); if (!a) return null
        const r: Artist = { id: 'itunes:' + ref, provider: 'itunes', name: a.artistName, tracks: songs(j) }; return r
      },
      related: async (ref, o) => {
        const t = songs(await getJson(url('/lookup', { id: ref, country: cc(o.region) }), o))[0]; if (!t) return []
        const j = await getJson(url('/search', { term: t.artist.split(/[,&]/)[0].trim(), media: 'music', entity: 'song', country: cc(o.region), limit: o.limit + 5 }), o)
        return songs(j).filter((x) => x.ref !== ref).slice(0, o.limit)
      },
    },
    playback: {
      async resolve(ref, o) {
        // Apple's catalogue is per storefront: a track is only found in the region that sells it.
        const t = ((await getJson(url('/lookup', { id: ref, country: cc(o.region) }))).results ?? []).find((r: any) => r.previewUrl)
        if (!t) throw new PlaybackUnavailable('no preview exists for this track')
        const p = await probeAudio(t.previewUrl)
        return { kind: 'preview', provider: 'itunes', url: t.previewUrl, fullLength: false, seconds: 30, verified: p.bytes > 0, cors: p.cors }
      },
    },
  }
}
export async function itunesCollections(cfg: Config, q: string, region: string, limit: number): Promise<{ albums: Album[]; artists: Artist[] }> {
  const x = (entity: string) => { const v = new URL(cfg.itunesBase + '/search'); for (const [k, val] of Object.entries({ term: q, media: 'music', entity, country: cc(region), limit })) v.searchParams.set(k, String(val)); return v }
  const [al, ar] = await Promise.all([getJson(x('album')).catch(() => ({ results: [] })), getJson(x('musicArtist')).catch(() => ({ results: [] }))])
  return {
    albums: (al.results ?? []).filter((c: any) => c.collectionId).map((c: any): Album => ({ id: 'itunes:' + c.collectionId, provider: 'itunes', title: c.collectionName, artist: c.artistName, art: art(c.artworkUrl100), year: c.releaseDate ? new Date(c.releaseDate).getFullYear() : undefined, tracks: [] })),
    artists: (ar.results ?? []).filter((a: any) => a.artistId).map((a: any): Artist => ({ id: 'itunes:' + a.artistId, provider: 'itunes', name: a.artistName, tracks: [] })),
  }
}
