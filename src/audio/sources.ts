import type { Config } from '../config.js'
import { getJson } from '../http.js'
import { coreTitle } from '../match.js'
import type { AudioSource, RawAudio, SongKey } from './types.js'
import { audiomackClient, STREAM_TTL_SEC, type AudiomackClient } from '../providers/audiomack.js'
import { providerPolicy } from '../provider-policy.js'

const first = (a: string) => a.split(/,|&| feat\.?| ft\.?/i)[0].trim()
const q1 = (k: SongKey) => `${coreTitle(k.title)} ${first(k.artist)}`.trim().slice(0, 100)
const plain = (v: unknown) => String(v ?? '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/\s+/g, ' ').trim()

export function audioSources(cfg: Config, am: AudiomackClient = audiomackClient(cfg), o: { audiomack?: boolean } = {}): AudioSource[] {
  // Audius: full-length, open API. Only tracks uploaded by a VERIFIED artist account count: an unverified upload of a film song is someone else's copy, not the rights holder's release. Searched by title+artist and by title alone (uploads often credit the label or the uploader).
  const audius: AudioSource = {
    info: { id: 'audius', label: 'Audius', kind: 'full', terms: 'Audius API terms / Open Music License: free, credit the artist, artist opt-outs respected.' },
    configured: () => true,
    async find(k) {
      const u = (query: string) => { const x = new URL(cfg.audiusBase + '/tracks/search'); x.searchParams.set('query', query); x.searchParams.set('limit', '15'); x.searchParams.set('app_name', cfg.appName); return x }
      const rows = await Promise.all([q1(k), coreTitle(k.title)].map((q) => getJson(u(q)).then((j) => (j.data ?? []) as any[]).catch(() => [] as any[])))
      const seen = new Set<string>(); const out: RawAudio[] = []
      for (const t of rows.flat()) if (t && t.is_streamable !== false && !t.is_delete && t.user?.is_verified && !seen.has(t.id)) { seen.add(t.id); out.push({ id: t.id, title: t.title, artist: t.user?.name ?? '', duration: t.duration ?? 0, art: t.artwork?.['480x480'] }) }
      return out
    },
    url: (c) => `${cfg.audiusBase}/tracks/${encodeURIComponent(c.id)}/stream?app_name=${encodeURIComponent(cfg.appName)}`,
  }
  // Audiomack: full-length streams from its documented Data API (OAuth 1.0a, credentials held by the backend). Stream links last ~10 s, so
  // a match is remembered but the link is minted fresh on every request (see resolver). Needs AUDIOMACK_CONSUMER_KEY/SECRET.
  const audiomack: AudioSource = {
    info: { id: 'audiomack', label: 'Audiomack', kind: 'full', terms: 'Audiomack Data API: signed requests with a consumer key issued by Audiomack; stream links expire in about 10 seconds.', expiresInSec: STREAM_TTL_SEC },
    configured: am.ready,
    async find(k) {
      const seen = new Set<string>(); const out: RawAudio[] = []
      const rows = await Promise.all([q1(k), coreTitle(k.title)].map((q) => am.search(q, 15).then((j) => am.rows(j)).catch(() => [] as any[])))
      for (const m of rows.flat()) if (m && m.id != null && (!m.type || m.type === 'song') && m.status !== 'unplayable' && !seen.has(String(m.id))) { seen.add(String(m.id)); out.push({ id: String(m.id), title: String(m.title ?? ''), artist: [am.name(m), m.featuring].filter(Boolean).join(', '), album: typeof m.album === 'string' ? m.album : undefined, duration: am.num(m.duration) }) }
      return out
    },
    async url(c) { return (await am.streamUrl(c.id)).url },
    transport: (url) => am.transportOf(url),
  }
  // Jamendo: full-length Creative Commons music; needs a free client id.
  const jamendo: AudioSource = {
    info: { id: 'jamendo', label: 'Jamendo', kind: 'full', terms: 'Jamendo API: free for non-commercial use; each track has its own Creative Commons licence.' },
    configured: () => !!cfg.jamendoId,
    async find(k) {
      const x = new URL('https://api.jamendo.com/v3.0/tracks/'); x.searchParams.set('client_id', cfg.jamendoId!); x.searchParams.set('format', 'json'); x.searchParams.set('limit', '15'); x.searchParams.set('search', q1(k)); x.searchParams.set('audioformat', 'mp32')
      return (((await getJson(x)).results ?? []) as any[]).filter((t) => t.audio).map((t) => ({ id: String(t.id), title: t.name, artist: t.artist_name, album: t.album_name, duration: Number(t.duration) || 0, url: t.audio, license: t.license_ccurl }))
    },
    url: (c) => c.url ?? null,
  }
  // Internet Archive: public-domain and openly licensed audio. Searched by title; only items with an mp3 and a stated length are candidates.
  const archive: AudioSource = {
    info: { id: 'internetarchive', label: 'Internet Archive', kind: 'full', terms: 'Internet Archive: only items the uploader licensed or that are public domain; check each item\'s licence.' },
    configured: () => true,
    async find(k) {
      const x = new URL('https://archive.org/advancedsearch.php'); x.searchParams.set('q', `title:("${coreTitle(k.title).replace(/"/g, '')}") AND mediatype:audio`); for (const f of ['identifier', 'title', 'creator']) x.searchParams.append('fl[]', f); x.searchParams.set('rows', '6'); x.searchParams.set('output', 'json')
      const docs: any[] = (await getJson(x)).response?.docs ?? []; const out: RawAudio[] = []
      for (const d of docs.slice(0, 4)) {
        const m = await getJson(`https://archive.org/metadata/${encodeURIComponent(d.identifier)}`, { timeoutMs: 6000 }).catch(() => null); if (!m) continue
        const f = (m.files ?? []).find((y: any) => /\.mp3$/i.test(y.name) && Number(y.length) > 0); if (!f) continue
        out.push({ id: d.identifier, title: String(d.title ?? ''), artist: String(Array.isArray(d.creator) ? d.creator[0] : d.creator ?? ''), duration: Math.round(Number(f.length)), url: `https://archive.org/download/${encodeURIComponent(d.identifier)}/${encodeURIComponent(f.name)}`, license: m.metadata?.licenseurl })
      }
      return out
    },
    url: (c) => c.url ?? null,
  }
  // Wikimedia Commons: full files from the official, no-key MediaWiki API. Commons accepts freely licensed/public-domain media only;
  // the licence URL travels with each candidate and the strict recording matcher still rejects covers, remixes and length mismatches.
  const commons: AudioSource = {
    info: { id: 'wikimedia', label: 'Wikimedia Commons', kind: 'full', terms: 'Wikimedia Commons API: freely licensed or public-domain media; preserve the per-file attribution and licence.' },
    configured: () => true,
    async find(k) {
      const x = new URL('https://commons.wikimedia.org/w/api.php')
      const queryTitle = k.title.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
      for (const [a, b] of Object.entries({ action: 'query', generator: 'search', gsrsearch: `"${queryTitle}" filetype:audio`, gsrnamespace: '6', gsrlimit: '10', prop: 'imageinfo', iiprop: 'url|mime|size|extmetadata', format: 'json', origin: '*' })) x.searchParams.set(a, b)
      const pages = Object.values((await getJson(x)).query?.pages ?? {}) as any[]
      return pages.flatMap((p): RawAudio[] => {
        const i = p.imageinfo?.[0], m = i?.extmetadata ?? {}, mime = String(i?.mime ?? ''); if (!i?.url || !(mime.startsWith('audio/') || mime === 'application/ogg') || !(Number(i.duration) > 0)) return []
        const artist = plain(m.Artist?.value || m.Author?.value || m.Credit?.value)
        let title = plain(m.ObjectName?.value) || plain(p.title).replace(/^File:/, '').replace(/\.[^.]+$/, '')
        if (artist && title.toLowerCase().startsWith(artist.toLowerCase() + ' - ')) title = title.slice(artist.length + 3)
        const license = plain(m.LicenseUrl?.value) || plain(m.LicenseShortName?.value || m.UsageTerms?.value)
        return [{ id: String(p.pageid), title, artist, duration: Number(i.duration), url: i.url, license }]
      })
    },
    url: (c) => c.url ?? null,
  }
  // Apple previews: 30 s of the exact recording from a very large catalogue.
  const itunes: AudioSource = {
    info: { id: 'itunes', label: 'Apple (30 s preview)', kind: 'preview', terms: 'iTunes Search API: free 30-second previews; not for full playback.' },
    configured: () => true,
    async find(k, o) {
      const x = new URL(cfg.itunesBase + '/search'); for (const [a, b] of Object.entries({ term: q1(k), media: 'music', entity: 'song', country: /^[A-Z]{2}$/.test(o.region) ? o.region : 'US', limit: '15' })) x.searchParams.set(a, b)
      return (((await getJson(x)).results ?? []) as any[]).filter((t) => t.previewUrl).map((t) => ({ id: String(t.trackId), title: t.trackName, artist: t.artistName, album: t.collectionName, duration: Math.round((t.trackTimeMillis ?? 0) / 1000), url: t.previewUrl }))
    },
    url: (c) => c.url ?? null,
  }
  // Deezer previews: a second source of 30 s previews (public API, no key).
  const deezer: AudioSource = {
    info: { id: 'deezer', label: 'Deezer (30 s preview)', kind: 'preview', terms: 'Deezer API: free 30-second previews with attribution; not for full playback.' },
    configured: () => true,
    async find(k) {
      const x = new URL('https://api.deezer.com/search'); x.searchParams.set('q', `${coreTitle(k.title)} ${first(k.artist)}`); x.searchParams.set('limit', '15')
      return (((await getJson(x)).data ?? []) as any[]).filter((t) => t.preview).map((t) => ({ id: String(t.id), title: t.title, artist: t.artist?.name ?? '', album: t.album?.title, duration: t.duration ?? 0, url: t.preview }))
    },
    url: (c) => c.url ?? null,
  }
  return [audius, ...((o.audiomack ?? providerPolicy.audiomack) ? [audiomack] : []), jamendo, archive, commons, itunes, deezer]
}
