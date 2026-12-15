import type { Config } from './config.js'
import type { Album, Artist, Lyrics, PlaybackInfo, Playlist, Provider, Shelf, Track } from './types.js'
import { Cache } from './cache.js'
import { HttpError, NotConfigured, PlaybackUnavailable } from './errors.js'
import { audius, audiusCollections } from './providers/audius.js'
import { itunes, itunesCollections } from './providers/itunes.js'
import { jamendo } from './providers/jamendo.js'
import { youtube } from './providers/youtube.js'
import { ytmusic } from './providers/ytmusic.js'
import { lrclib } from './providers/lrclib.js'

export type ProviderNote = { provider: string; ok: boolean; error?: string; ms: number }
const TTL = { search: 15 * 60e3, suggest: 30 * 60e3, trending: 30 * 60e3, entity: 60 * 60e3, lyrics: 24 * 3600e3, playback: 10 * 60e3 }
const settled = async <T>(p: Provider, f: () => Promise<T>, notes: ProviderNote[]): Promise<T | undefined> => {
  const t = Date.now()
  try { const v = await f(); notes.push({ provider: p.id, ok: true, ms: Date.now() - t }); return v }
  catch (e) { notes.push({ provider: p.id, ok: false, error: e instanceof HttpError ? e.code : 'error', ms: Date.now() - t }); return undefined }
}
export const splitId = (id: string): [string, string] => { const i = id.indexOf(':'); if (i < 1) throw new HttpError(400, 'bad-id', 'ids look like provider:ref'); return [id.slice(0, i), id.slice(i + 1)] }

export function createCatalog(cfg: Config) {
  const yt = youtube(cfg), ytm = ytmusic(cfg)
  // YouTube first: it is the main catalogue; Audius and Apple previews follow as optional providers.
  const providers: Provider[] = [ytm, yt, audius(cfg), itunes(cfg), jamendo(cfg)]
  const cache = new Cache(2000)
  const byId = (id: string) => { const p = providers.find((x) => x.id === id); if (!p) throw new HttpError(404, 'unknown-provider', `no provider "${id}"`); return p }
  const live = (only?: string[]) => providers.filter((p) => p.configured() && p.metadata && (!only?.length || only.includes(p.id)))
  const interleave = (lists: Track[][]) => { const out: Track[] = []; for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (l[i]) out.push(l[i]); return out }

  return {
    cfg, providers, cache, youtube: yt, ytmusic: ytm,
    async search(q: string, o: { region: string; limit: number; providers?: string[]; collections?: boolean }) {
      const notes: ProviderNote[] = []
      const key = `search|${o.region}|${o.limit}|${o.providers?.join(',') ?? ''}|${o.collections ? 1 : 0}|${q.toLowerCase()}`
      const res = await cache.wrap(key, TTL.search, async () => {
        const ps = live(o.providers)
        const tracks = await Promise.all(ps.map((p) => settled(p, () => p.metadata!.search(q, { region: o.region, limit: o.limit }), notes)))
        let albums: Album[] = [], artists: Artist[] = [], playlists: Playlist[] = []
        if (o.collections) {
          const c = await Promise.all([
            ps.some((p) => p.id === 'audius') ? audiusCollections(cfg, q, 5).catch(() => null) : null,
            ps.some((p) => p.id === 'itunes') ? itunesCollections(cfg, q, o.region, 5).catch(() => null) : null,
            ps.some((p) => p.id === 'ytmusic') ? ytm.metadata!.searchCollections!(q, { region: o.region, limit: 5 }).catch(() => null) : null,
          ])
          albums = c.flatMap((x) => x?.albums ?? []); artists = c.flatMap((x) => x?.artists ?? []); playlists = c.flatMap((x) => (x as any)?.playlists ?? [])
        }
        return { byProvider: Object.fromEntries(ps.map((p, i) => [p.id, tracks[i] ?? []])) as Record<string, Track[]>, albums, artists, playlists, notes: [...notes] }
      })
      return { tracks: interleave(Object.values(res.byProvider)), byProvider: res.byProvider, albums: res.albums, artists: res.artists, playlists: res.playlists, notes: res.notes }
    },
    async suggest(q: string, region: string) {
      return cache.wrap(`suggest|${region}|${q.toLowerCase()}`, TTL.suggest, async () => {
        const notes: ProviderNote[] = []
        const r = await Promise.all(live().filter((p) => p.metadata!.suggest && p.id !== 'youtube').map((p) => settled(p, () => p.metadata!.suggest!(q, { region, limit: 8 }), notes)))
        return [...new Set(r.flat().filter(Boolean) as string[])].slice(0, 8)
      })
    },
    async trending(region: string, limit: number, only?: string[], language?: string) {
      const notes: ProviderNote[] = []
      const ps = live(only).filter((p) => p.metadata!.trending)
      const lists = await Promise.all(ps.map((p) => cache.wrap(`trend|${p.id}|${region}|${limit}|${language ?? ''}`, TTL.trending, () => p.metadata!.trending!({ region, limit, language })).then((v) => { notes.push({ provider: p.id, ok: true, ms: 0 }); return v }).catch((e) => { notes.push({ provider: p.id, ok: false, error: e instanceof HttpError ? e.code : 'error', ms: 0 }); return [] as Track[] })))
      return { shelves: ps.map((p, i): Shelf => ({ id: `trending-${p.id}`, title: language ? `Trending ${language[0].toUpperCase() + language.slice(1)} songs` : `Trending on ${p.label}`, provider: p.id, items: lists[i] })).filter((s) => s.items.length), notes }
    },
    async home(region: string) {
      const t = await this.trending(region, 20)
      const all = interleave(t.shelves.map((s) => s.items))
      const shelves: Shelf[] = [...t.shelves]
      for (const p of live().filter((x) => x.metadata!.home)) {
        const h = await cache.wrap(`home|${p.id}|${region}`, TTL.trending, () => p.metadata!.home!({ region, limit: 20 })).catch(() => [] as Shelf[])
        shelves.push(...h)
      }
      if (all.length > 8) shelves.push({ id: 'mixed', title: 'Picked for you', provider: 'mixed', items: all.slice(0, 16) })
      return { region, shelves, notes: t.notes }
    },
    async entity<T>(kind: 'track' | 'album' | 'artist' | 'playlist', id: string, region: string): Promise<T> {
      const [pid, ref] = splitId(id); const p = byId(pid)
      if (!p.configured()) throw new NotConfigured(`${p.label} is not configured`)
      const f = p.metadata?.[kind]; if (!f) throw new HttpError(404, 'unsupported', `${p.label} has no ${kind} lookup`)
      const v = await cache.wrap(`${kind}|${id}|${region}`, TTL.entity, () => (f as any).call(p.metadata, ref, { region }))
      if (!v) throw new HttpError(404, 'not-found', `${kind} not found`)
      return v as T
    },
    async related(id: string, region: string, limit: number): Promise<Track[]> {
      const [pid, ref] = splitId(id); const p = byId(pid)
      if (!p.configured()) throw new NotConfigured(`${p.label} is not configured`)
      if (!p.metadata?.related) throw new HttpError(404, 'unsupported', `${p.label} cannot suggest related music`)
      return cache.wrap(`related|${id}|${region}|${limit}`, TTL.entity, () => p.metadata!.related!(ref, { region, limit }))
    },
    /** Playback is resolved separately from metadata: a track can be searchable and still not playable. */
    async playback(id: string, region: string): Promise<PlaybackInfo> {
      const [pid, ref] = splitId(id); const p = byId(pid)
      if (!p.configured()) throw new NotConfigured(`${p.label} is not configured`)
      if (!p.playback) throw new PlaybackUnavailable(`${p.label} offers no playback`)
      return cache.wrap(`play|${id}|${region}`, TTL.playback, () => p.playback!.resolve(ref, { region }), 0)
    },
    /** Another embeddable upload of the same song: official YouTube when it is configured, else the experimental provider. */
    async alternative(s: { title: string; artist: string; duration: number; exclude: string }, region: string): Promise<Track | null> {
      const p = yt.configured() ? yt : ytm.configured() ? ytm : null
      if (!p) throw new NotConfigured('no YouTube provider is configured')
      return p.alternative(s, region)
    },
    async lyrics(q: { title: string; artist: string; duration?: number }): Promise<Lyrics | null> {
      return cache.wrap(`lyr|${q.title.toLowerCase()}|${q.artist.toLowerCase()}|${Math.round((q.duration ?? 0) / 5)}`, TTL.lyrics, () => lrclib(cfg, q).then((v) => v ?? null))
    },
    async providerStatus(probe: boolean) {
      return Promise.all(providers.map(async (p) => {
        let reachable: boolean | undefined, latencyMs: number | undefined
        if (probe && p.configured() && p.probe) { const t = Date.now(); try { await p.probe(); reachable = true } catch { reachable = false } latencyMs = Date.now() - t }
        return { id: p.id, label: p.label, configured: p.configured(), needs: p.configured() ? undefined : p.needs, capabilities: p.capabilities, playbackKind: p.id === 'youtube' || p.id === 'ytmusic' ? 'embed' : p.id === 'itunes' ? 'preview' : 'audio', reachable, latencyMs, terms: p.terms, quota: p.id === 'youtube' && p.configured() ? yt.quota() : undefined }
      }))
    },
  }
}
export type Catalog = ReturnType<typeof createCatalog>
