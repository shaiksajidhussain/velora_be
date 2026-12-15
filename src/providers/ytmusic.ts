import { Innertube } from 'youtubei.js'
import type { Config } from '../config.js'
import type { Album, Artist, Collection, Playlist, Provider, Shelf, Track } from '../types.js'
import { HttpError, PlaybackUnavailable } from '../errors.js'
import { judgeRecording } from '../match.js'

/**
 * EXPERIMENTAL, local catalogue testing only. YouTube Music metadata through YouTube.js (an unofficial InnerTube client).
 *  - No Google API key, no login, no cookies: an anonymous session, exactly like opening music.youtube.com signed out.
 *  - `retrieve_player: false`: the player script is never downloaded, so no signature/`n` deciphering is possible, and this file only
 *    uses the search / browse / next endpoints. It never asks for streaming data (a test fails if that ever changes).
 *  - Metadata only. Playback is YouTube's own visible embedded player, after a keyless oEmbed check that the video may be embedded.
 * It is unofficial: YouTube can change or block it at any time and its terms may not allow it in a public product.
 */
const LANG = new Set(['telugu', 'tamil', 'hindi', 'malayalam', 'kannada', 'punjabi', 'bengali', 'marathi', 'korean', 'english', 'japanese', 'spanish'])
const sq = (u?: string, px = 544) => (u ? u.replace(/=w\d+-h\d+(-[a-z0-9-]+)?$/i, `=w${px}-h${px}-l90-rj`) : undefined)
const biggest = (a?: { url: string; width?: number }[]) => (a?.length ? [...a].sort((x, y) => (y.width ?? 0) - (x.width ?? 0))[0].url : undefined)
const txt = (v: any): string => (typeof v === 'string' ? v : v?.text ?? '')
const timeout = <T>(p: Promise<T>, ms = 12000): Promise<T> => Promise.race([p, new Promise<T>((_, r) => setTimeout(() => r(new HttpError(502, 'upstream', 'YouTube Music timed out')), ms))])

type AlternativeQuery = { title: string; artist: string; duration: number; exclude: string[] }
export function ytmusic(cfg: Config): Provider & { alternatives: (s: AlternativeQuery, region: string, limit?: number) => Promise<Track[]> } {
  const clients = new Map<string, Promise<Innertube>>()
  const client = (region: string) => {
    const k = /^[A-Z]{2}$/.test(region) ? region : 'US'
    let c = clients.get(k)
    if (!c) { c = Innertube.create({ retrieve_player: false, generate_session_locally: true, location: k, lang: 'en' }); clients.set(k, c); c.catch(() => clients.delete(k)) }
    return c
  }
  /** One retry with a fresh session when YouTube answers badly. */
  async function run<T>(region: string, f: (yt: Innertube) => Promise<T>): Promise<T> {
    for (let i = 0; ; i++) {
      try { return await timeout(client(region).then(f)) }
      catch (e) {
        if (i === 1) throw e instanceof HttpError ? e : new HttpError(502, 'upstream', 'YouTube Music did not answer: ' + String((e as Error).message ?? e).slice(0, 100))
        clients.delete(/^[A-Z]{2}$/.test(region) ? region : 'US')
      }
    }
  }
  const col = (it: any, i: number): string => txt(it.flex_columns?.[i]?.title)
  // Songs carry `artists`; videos and trending rows only name the channel in the second text column ("Artist • 32M views").
  const artistsOf = (it: any): string => (it.artists?.map((a: any) => a.name).filter(Boolean).join(', ') || it.author?.name || txt(it.subtitle).split('•')[0].trim() || col(it, 1).split('•')[0].trim() || 'Unknown artist').replace(/ - Topic$/, '')
  const clock = (t: string) => { const m = /^(?:(\d+):)?(\d+):(\d\d)$/.exec(t.trim()); return m ? +(m[1] ?? 0) * 3600 + +m[2] * 60 + +m[3] : 0 }
  /** Songs and videos from any of the shapes YouTube Music uses. */
  function toTrack(it: any, art?: string): Track | null {
    const id: string | undefined = it?.video_id ?? (it?.item_type === 'song' || it?.item_type === 'video' ? it?.id : undefined) ?? it?.endpoint?.payload?.videoId
    const title = txt(it?.title); if (!id || !title || !/^[\w-]{11}$/.test(id)) return null
    const dur = it.duration?.seconds ?? clock(txt(it.fixed_columns?.[0]?.title)) ?? 0
    const th = it.thumbnails ? biggest(it.thumbnails) : Array.isArray(it.thumbnail) ? biggest(it.thumbnail) : biggest(it.thumbnail?.contents)
    return { id: 'ytmusic:' + id, provider: 'ytmusic', ref: id, title, artist: artistsOf(it), album: it.album?.name, art: art ?? (it.item_type === 'video' ? th : sq(th)) ?? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, duration: typeof dur === 'number' ? dur : 0, explicit: !!it.is_explicit, playback: 'embed' }
  }
  const tracksOf = (items: any[] | undefined, art?: string) => (items ?? []).map((i) => toTrack(i, art)).filter(Boolean) as Track[]
  const toCollection = (it: any): Collection | null => {
    const id = it?.id ?? it?.endpoint?.payload?.browseId, t = txt(it?.title); if (!id || !t) return null
    const kind = /^MPRE|^OLAK/.test(id) || it.item_type === 'album' ? 'album' : /^VL|^PL|^RD/.test(id) || it.item_type === 'playlist' ? 'playlist' : null
    return kind ? { id: 'ytmusic:' + id.replace(/^VL/, ''), kind, title: t, subtitle: txt(it.subtitle) || undefined, art: sq(biggest(it.thumbnail?.contents ?? it.thumbnail ?? it.thumbnails)) } : null
  }
  /** The country chart page: "Video charts" (top videos for the country) and, where offered, "Languages" playlists. Cached for an hour. */
  const chartCache = new Map<string, { at: number; v: { videoCharts: { title: string; id: string }[]; languages: { title: string; id: string }[] } }>()
  async function charts(yt: Innertube, country: string) {
    const hit = chartCache.get(country); if (hit && Date.now() - hit.at < 3600e3) return hit.v
    const r: any = await yt.actions.execute('/browse', { client: 'YTMUSIC', browseId: 'FEmusic_charts', formData: { selectedValues: [country] }, parse: false })
    const secs: any[] = r.data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents ?? []
    const pick = (name: string) => (secs.find((x) => x.musicCarouselShelfRenderer?.header?.musicCarouselShelfBasicHeaderRenderer?.title?.runs?.[0]?.text === name)?.musicCarouselShelfRenderer?.contents ?? [])
      .map((x: any) => x.musicTwoRowItemRenderer).filter(Boolean).map((q: any) => ({ title: String(q.title?.runs?.[0]?.text ?? ''), id: String(q.navigationEndpoint?.browseEndpoint?.browseId ?? '') })).filter((c: any) => c.id)
    const v = { videoCharts: pick('Video charts'), languages: pick('Languages') }; chartCache.set(country, { at: Date.now(), v }); return v
  }
  const songs = async (yt: Innertube, q: string, type: 'song' | 'video') => { const s = await yt.music.search(q, { type }); return ((s as any).contents?.[0]?.contents ?? []) as any[] }
  const shelfOf = (id: string, title: string, items: any[]): Shelf => ({ id, title, provider: 'ytmusic', items: tracksOf(items), collections: items.map(toCollection).filter(Boolean) as Collection[] })
  const upNext = async (ref: string, region: string) => run(region, async (yt) => ((await yt.music.getUpNext(ref)) as any).contents as any[])
  const search = async (q: string, region: string, limit: number) => run(region, async (yt) => {
    let rows = tracksOf(await songs(yt, q, 'song')); if (rows.length < 3) rows = [...rows, ...tracksOf(await songs(yt, q, 'video')).filter((v) => !rows.some((r) => r.ref === v.ref))]
    return rows.slice(0, limit)
  })
  const ensureEmbeddable = async (ref: string) => {
    if (!/^[\w-]{11}$/.test(ref)) throw new PlaybackUnavailable('bad video id')
    const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + ref), { signal: AbortSignal.timeout(8000) }).catch(() => null)
    if (!r) throw new PlaybackUnavailable('could not check this video')
    if (r.status === 401) throw new PlaybackUnavailable('the owner does not allow this video to be played outside YouTube')
    if (r.status === 404) throw new PlaybackUnavailable('this video is private or no longer exists')
    if (!r.ok) throw new PlaybackUnavailable(`YouTube answered ${r.status}`)
  }

  return {
    id: 'ytmusic', label: 'YouTube Music (experimental)', configured: () => cfg.innertube, needs: 'INNERTUBE_EXPERIMENTAL=1',
    capabilities: ['search', 'suggest', 'trending', 'track', 'album', 'artist', 'playlist', 'related', 'home'],
    terms: 'UNOFFICIAL: YouTube.js talks to YouTube Music\'s private InnerTube API without a key. May break or be blocked at any time; Google\'s terms may not allow it in a public product. Local testing only. Metadata only: never requests stream URLs. Playback is YouTube\'s own visible embed (no audio-only, no background play).',
    probe: async () => { await run('US', async (yt) => { await yt.music.getSearchSuggestions('a') }) },
    metadata: {
      search: (q, o) => search(q, o.region, o.limit),
      suggest: (q, o) => run(o.region, async (yt) => { const r: any[] = await yt.music.getSearchSuggestions(q); return [...new Set(r.flatMap((s) => (s.contents ?? []).map((c: any) => txt(c.suggestion))).filter(Boolean))].slice(0, 8) as string[] }),
      track: async (ref, o) => { const c = await upNext(ref, o.region); return tracksOf(c).find((t) => t.ref === ref) ?? null },
      related: async (ref, o) => tracksOf((await upNext(ref, o.region)).slice(1)).slice(0, o.limit),   // "up next": the radio YouTube Music builds from this song
      album: (ref, o) => run(o.region, async (yt) => {
        const a: any = await yt.music.getAlbum(ref); const h = a.header; const art = sq(biggest(h?.thumbnails) ?? biggest(h?.thumbnail?.contents))
        const year = Number(/(\d{4})/.exec(txt(h?.subtitle))?.[1]) || undefined
        const out: Album = { id: 'ytmusic:' + ref, provider: 'ytmusic', title: txt(h?.title), artist: txt(h?.strapline_text_one) || artistsOf(a.contents?.[0] ?? {}), art, year, tracks: tracksOf(a.contents, art) }
        return out.title ? out : null
      }),
      artist: (ref, o) => run(o.region, async (yt) => {
        const a: any = await yt.music.getArtist(ref); const h = a.header; if (!h) return null
        const shelves: any[] = a.sections ?? []
        const top = shelves.find((s) => s.type === 'MusicShelf'); const albums = shelves.find((s) => /album/i.test(txt(s.header?.title)))
        const out: Artist = { id: 'ytmusic:' + ref, provider: 'ytmusic', name: txt(h.title), art: sq(biggest(h.thumbnail?.contents ?? h.thumbnail), 800), tracks: tracksOf(top?.contents),
          albums: ((albums?.contents ?? []) as any[]).map((x) => ({ id: 'ytmusic:' + x.id, provider: 'ytmusic', title: txt(x.title), artist: txt(h.title), art: sq(biggest(x.thumbnail)), tracks: [] })) }
        return out
      }),
      playlist: (ref, o) => run(o.region, async (yt) => {
        const p: any = await yt.music.getPlaylist(ref.replace(/^VL/, '')); const h = p.header; const items: any[] = p.items ?? []
        return items.length ? ({ id: 'ytmusic:' + ref, provider: 'ytmusic', title: txt(h?.title), subtitle: txt(h?.subtitle) || undefined, art: sq(biggest(h?.thumbnails) ?? biggest(h?.thumbnail?.contents)), tracks: tracksOf(items) } satisfies Playlist) : null
      }),
      searchCollections: (q, o) => run(o.region, async (yt) => {
        const rows = async (type: string) => { const s: any = await yt.music.search(q, { type: type as any }); return (s.contents?.[0]?.contents ?? []).slice(0, o.limit) as any[] }
        const [al, ar, pl] = await Promise.all([rows('album').catch(() => []), rows('artist').catch(() => []), rows('playlist').catch(() => [])])
        return {
          albums: al.map(toCollection).filter(Boolean).map((c: any): Album => ({ id: c.id, provider: 'ytmusic', title: c.title, artist: c.subtitle ?? '', art: c.art, tracks: [] })),
          artists: ar.filter((x) => x.id).map((x): Artist => ({ id: 'ytmusic:' + x.id, provider: 'ytmusic', name: txt(x.name ?? x.title), art: sq(biggest(x.thumbnails)), tracks: [] })),
          playlists: pl.map(toCollection).filter(Boolean).map((c: any): Playlist => ({ id: c.id, provider: 'ytmusic', title: c.title, subtitle: c.subtitle, art: c.art, tracks: [] })),
        }
      }),
      /**
       * Trending. YouTube Music publishes weekly chart playlists per country and, for India, per language ("Top Weekly Videos Telugu",
       * "...Tamil", "...Hindi", "...International"). Those are used when they exist; otherwise a search for "<language> trending songs".
       */
      trending: (o) => run(o.region, async (yt) => {
        const lang = o.language?.toLowerCase()
        const fromPlaylist = async (id: string) => { const p: any = await yt.music.getPlaylist(id.replace(/^VL/, '')).catch(() => null); return tracksOf(p?.items) }
        if (lang && LANG.has(lang)) {
          const want = lang === 'english' ? 'international' : lang
          const hit = (await charts(yt, 'IN')).languages.find((c: { title: string }) => c.title.toLowerCase().includes(want))
          const t = hit ? await fromPlaylist(hit.id) : []
          if (t.length >= 8) return t.slice(0, o.limit)
          const s: any = await yt.music.search(`${lang} trending songs`, { type: 'playlist' })
          for (const pl of ((s.contents?.[0]?.contents ?? []) as any[]).slice(0, 4)) { const t2 = await fromPlaylist(String(pl.id)); if (t2.length >= 8) return t2.slice(0, o.limit) }
          return search(`${lang} trending songs`, o.region, o.limit)
        }
        const top = (await charts(yt, o.region)).videoCharts[0]
        const t = top ? await fromPlaylist(top.id) : []
        if (t.length >= 8) return t.slice(0, o.limit)
        const ex: any = await yt.music.getExplore(); const sec = (ex.sections as any[]).find((x) => /trending/i.test(txt(x.header?.title)))
        return tracksOf(sec?.contents).slice(0, o.limit)
      }),
      home: (o) => run(o.region, async (yt) => {
        const [home, ex]: any[] = await Promise.all([yt.music.getHomeFeed(), yt.music.getExplore()])
        const out: Shelf[] = []
        for (const s of (ex.sections as any[]) ?? []) { const t = txt(s.header?.title); if (/new albums|new music videos/i.test(t)) out.push(shelfOf('yt-' + t.toLowerCase().replace(/\W+/g, '-'), t, s.contents ?? [])) }
        for (const s of (home.sections as any[]) ?? []) { const t = txt(s.header?.title); if (t && s.contents?.length) out.push(shelfOf('yt-home-' + t.toLowerCase().replace(/\W+/g, '-'), t, s.contents)) }
        return out.filter((x) => x.items.length || x.collections?.length)
      }),
    },
    playback: {
      // Keyless, official oEmbed: 200 = may be embedded, 401 = the owner disabled embedding, 404 = gone/private. Says nothing of regional blocks.
      async resolve(ref) {
        await ensureEmbeddable(ref)
        return { kind: 'embed', provider: 'youtube', videoId: ref, fullLength: true, note: 'Plays in YouTube\'s own visible player only: video must stay on screen, no background playback.' }
      },
    },
    alternatives: async (s, region, limit = 5) => {
      const items = await search(`${s.title} ${s.artist.split(',')[0]}`.slice(0, 100), region, 25), skip = new Set(s.exclude)
      const exact = items.map((t) => ({ t, v: judgeRecording(s, { id: t.ref, title: t.title + (t.album ? ` (${t.album})` : ''), artist: t.artist, duration: t.duration }) }))
        .filter((x) => !skip.has(x.t.ref) && x.v.ok).sort((a, b) => b.v.score - a.v.score)
      const out: Track[] = []
      for (const x of exact) { try { await ensureEmbeddable(x.t.ref); out.push(x.t) } catch { /* prohibited */ } if (out.length >= limit) break }
      return out
    },
  }
}
