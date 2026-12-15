import type { Config } from '../config.js'
import type { Lyrics } from '../types.js'
import { getJson } from '../http.js'

const strip = (s: string) => s.replace(/\s*[\(\[][^)\]]*(official|video|audio|lyric|visuali[sz]er|remaster|hd|4k|from ")[^)\]]*[\)\]]/gi, '').replace(/\s*-\s*topic$/i, '').trim()
export function parseLrc(text: string): { time: number; text: string }[] {
  const out: { time: number; text: string }[] = []
  for (const l of text.split('\n')) { const m = /^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/.exec(l); if (m && m[3]) out.push({ time: +m[1] * 60 + +m[2], text: m[3] }) }
  return out
}
/** LRCLIB: free, open synced-lyrics database. Looked up by title, artist and length so another recording's lyrics are never used. */
export async function lrclib(cfg: Config, q: { title: string; artist: string; duration?: number }): Promise<Lyrics | null> {
  const title = strip(q.title), artist = strip(q.artist.split(/[,&]/)[0])
  const pick = (r: any): Lyrics | null => r ? { source: 'lrclib', synced: r.syncedLyrics ? parseLrc(r.syncedLyrics) : [], plain: r.plainLyrics || undefined, instrumental: !!r.instrumental } : null
  const get = new URL(cfg.lrclibBase + '/get'); get.searchParams.set('track_name', title); get.searchParams.set('artist_name', artist); if (q.duration) get.searchParams.set('duration', String(Math.round(q.duration)))
  const exact = await getJson(get).then(pick).catch(() => null)
  if (exact && (exact.synced.length || exact.plain)) return exact
  const s = new URL(cfg.lrclibBase + '/search'); s.searchParams.set('track_name', title); s.searchParams.set('artist_name', artist)
  const rows = (await getJson<any[]>(s).catch(() => [])).filter((r) => !q.duration || !r.duration || Math.abs(r.duration - q.duration) <= Math.max(6, q.duration * 0.04))
  return pick(rows.find((r) => r.syncedLyrics) ?? rows.find((r) => r.plainLyrics))
}
