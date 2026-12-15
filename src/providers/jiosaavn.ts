import type { Config } from '../config.js'
import type { Album, Artist, Playlist, Provider, Track } from '../types.js'
import { getJson } from '../http.js'
import { PlaybackUnavailable } from '../errors.js'

/**
 * JioSaavn CATALOGUE (experimental, metadata only).
 *
 * What it does: search, suggestions, albums, artists and playlists, using the same public web endpoints jiosaavn.com's own site calls
 * (the call names follow sumitkolhe/jiosaavn-api, MIT). It sends an honest User-Agent, no cookies and no credentials.
 * What it deliberately does NOT do: it never reads `encrypted_media_url` / `media_preview_url`, never decrypts anything and never returns an
 * audio address. That part of the upstream projects (a hard-coded DES key to unwrap JioSaavn's protected media URLs) is circumvention and is not
 * implemented. Songs found here are played from audio that is allowed for the exact recording (audio resolver), or in YouTube's own player.
 * JioSaavn's published API policy treats this interface as private; enabling this provider is a deliberate, local, experimental choice.
 */
const BASE = 'https://www.jiosaavn.com/api.php'
const ent = (s: unknown) => String(s ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#039;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim()
const img = (u?: string) => (u ? u.replace(/\d+x\d+(\.\w+)$/, '500x500$1') : undefined)
const names = (m: any, key = 'primary_artists') => (Array.isArray(m?.artistMap?.[key]) ? m.artistMap[key] : []).map((a: any) => ent(a.name)).filter(Boolean)

export function jiosaavn(_cfg: Config): Provider {
  const call = (name: string, q: Record<string, string | number>, o: { signal?: AbortSignal } = {}) => {
    const x = new URL(BASE)
    for (const [k, v] of Object.entries({ __call: name, _format: 'json', _marker: 0, api_version: 4, ctx: 'web6dot0', ...q })) x.searchParams.set(k, String(v))
    return getJson(x, { ...o, timeoutMs: 9000 })
  }
  const song = (s: any): Track | null => {
    if (!s?.id || !s.title) return null
    const mi = s.more_info ?? {}, artists = names(mi).length ? names(mi) : ent(s.subtitle).split(' - ')[0].split(/,/).map((x) => x.trim()).filter(Boolean)
    return {
      id: 'jiosaavn:' + s.id, provider: 'jiosaavn', ref: String(s.id), title: ent(s.title), artist: artists.join(', ') || 'Unknown artist', album: ent(mi.album) || undefined,
      art: img(s.image), duration: Number(mi.duration) || 0, explicit: String(s.explicit_content) === '1' || undefined, year: Number(s.year) || undefined,
      language: s.language || undefined, label: ent(mi.label) || undefined, playback: 'resolve',
    }
  }
  const songs = (rows: any[] | undefined) => (rows ?? []).map(song).filter((x): x is Track => !!x)
  return {
    id: 'jiosaavn', label: 'JioSaavn catalogue', configured: () => true,
    capabilities: ['search', 'suggest', 'track', 'album', 'artist', 'playlist', 'related'],
    terms: 'Unofficial: JioSaavn\'s web interface, metadata only. JioSaavn\'s policy treats this interface as private. No audio is requested, decrypted or returned.',
    probe: async () => { await call('search.getResults', { q: 'a', p: 1, n: 1 }) },
    metadata: {
      search: async (q, o) => songs((await call('search.getResults', { q, p: 1, n: Math.min(o.limit, 30) }, o)).results).slice(0, o.limit),
      suggest: async (q, o) => { const j = await call('autocomplete.get', { query: q }, o); return [...new Set<string>((j?.songs?.data ?? []).map((s: any) => ent(s.title)))].slice(0, 10) },
      track: async (ref, o) => songs([((await call('song.getDetails', { pids: ref }, o)).songs ?? []).find((s: any) => s?.id === ref)])[0] ?? null,
      album: async (ref, o) => {
        const j = await call('content.getAlbumDetails', { albumid: ref }, o); if (!j?.id) return null
        const a: Album = { id: 'jiosaavn:' + ref, provider: 'jiosaavn', title: ent(j.title), artist: names(j.more_info).join(', ') || ent(j.subtitle), art: img(j.image), year: Number(j.year) || undefined, tracks: songs(j.list) }; return a
      },
      artist: async (ref, o) => {
        const j = await call('artist.getArtistPageDetails', { artistId: ref }, o); if (!j?.artistId && !j?.name) return null
        const a: Artist = { id: 'jiosaavn:' + ref, provider: 'jiosaavn', name: ent(j.name), art: img(j.image), tracks: songs(j.topSongs), albums: ((j.topAlbums ?? []) as any[]).map((x) => ({ id: 'jiosaavn:' + x.id, provider: 'jiosaavn', title: ent(x.title), artist: ent(x.subtitle), art: img(x.image), year: Number(x.year) || undefined, tracks: [] })) }; return a
      },
      playlist: async (ref, o) => {
        const j = await call('playlist.getDetails', { listid: ref }, o); if (!j?.id) return null
        const p: Playlist = { id: 'jiosaavn:' + ref, provider: 'jiosaavn', title: ent(j.title), art: img(j.image), subtitle: ent(j.subtitle) || undefined, tracks: songs(j.list) }; return p
      },
      related: async (ref, o) => {
        const t = await call('song.getDetails', { pids: ref }, o).then((j: any) => (j.songs ?? []).find((s: any) => s?.id === ref)).catch(() => null); if (!t) return []
        const first = names(t.more_info)[0] ?? ent(t.subtitle).split(',')[0]
        return songs((await call('search.getResults', { q: first, p: 1, n: o.limit + 5 }, o)).results).filter((x) => x.ref !== ref).slice(0, o.limit)
      },
      searchCollections: async (q, o) => {
        const [al, ar, pl] = await Promise.all(['search.getAlbumResults', 'search.getArtistResults', 'search.getPlaylistResults'].map((n) => call(n, { q, p: 1, n: Math.min(o.limit, 10) }, o).catch(() => ({ results: [] }))))
        return {
          albums: ((al.results ?? []) as any[]).map((x): Album => ({ id: 'jiosaavn:' + x.id, provider: 'jiosaavn', title: ent(x.title), artist: ent(x.subtitle), art: img(x.image), year: Number(x.year) || undefined, tracks: [] })),
          artists: ((ar.results ?? []) as any[]).map((x): Artist => ({ id: 'jiosaavn:' + x.id, provider: 'jiosaavn', name: ent(x.title), art: img(x.image), tracks: [] })),
          playlists: ((pl.results ?? []) as any[]).map((x): Playlist => ({ id: 'jiosaavn:' + x.id, provider: 'jiosaavn', title: ent(x.title), art: img(x.image), tracks: [] })),
        }
      },
    },
    playback: { resolve: async () => { throw new PlaybackUnavailable('JioSaavn is used for catalogue data only; audio comes from the exact-recording resolver') } },
  }
}
