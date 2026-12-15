import type { Config } from '../config.js'
import type { Provider, Track } from '../types.js'
import { getJson } from '../http.js'
import { NotConfigured, PlaybackUnavailable } from '../errors.js'
import { probeAudio } from './verify.js'

/** Jamendo: free Creative Commons music, full-length streams. Needs a free client id from devportal.jamendo.com (set JAMENDO_CLIENT_ID); non-commercial use only. */
export function jamendo(cfg: Config): Provider {
  const id = () => { if (!cfg.jamendoId) throw new NotConfigured('Jamendo needs JAMENDO_CLIENT_ID'); return cfg.jamendoId }
  const url = (q: Record<string, string | number>) => { const x = new URL('https://api.jamendo.com/v3.0/tracks/'); x.searchParams.set('client_id', id()); x.searchParams.set('format', 'json'); x.searchParams.set('audioformat', 'mp32'); for (const [k, v] of Object.entries(q)) x.searchParams.set(k, String(v)); return x }
  const map = (t: any): Track => ({ id: 'jamendo:' + t.id, provider: 'jamendo', ref: String(t.id), title: t.name, artist: t.artist_name, album: t.album_name, art: t.image || t.album_image, duration: Number(t.duration) || 0, playback: 'full' })
  const rows = (j: any) => ((j?.results ?? []) as any[]).filter((t) => t.audio).map(map)
  return {
    id: 'jamendo', label: 'Jamendo', configured: () => !!cfg.jamendoId, needs: 'JAMENDO_CLIENT_ID', capabilities: ['search', 'trending', 'track'],
    terms: 'Jamendo API terms: free for non-commercial use, commercial use needs a licence from Jamendo; each track has its own Creative Commons licence.',
    probe: async () => { await getJson(url({ limit: 1 }), { timeoutMs: 5000 }) },
    metadata: {
      search: async (q, o) => rows(await getJson(url({ search: q, limit: o.limit }), o)),
      trending: async (o) => rows(await getJson(url({ order: 'popularity_week', limit: o.limit }), o)),
      track: async (ref, o) => rows(await getJson(url({ id: ref }), o))[0] ?? null,
    },
    playback: {
      async resolve(ref) {
        const t = (await getJson(url({ id: ref }))).results?.[0]; if (!t?.audio) throw new PlaybackUnavailable('Jamendo has no stream for this track')
        const p = await probeAudio(t.audio)
        return { kind: 'audio', provider: 'jamendo', url: t.audio, fullLength: true, verified: true, mime: p.mime, cors: p.cors, attribution: `Jamendo, Creative Commons${t.license_ccurl ? ' (' + t.license_ccurl + ')' : ''}` }
      },
    },
  }
}
