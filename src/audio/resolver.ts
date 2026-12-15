import type { Config } from '../config.js'
import { Cache } from '../cache.js'
import { judgeRecording } from '../match.js'
import { probeAudio } from '../providers/verify.js'
import { audioSources } from './sources.js'
import type { AudioChoice, AudioResolution, AudioSource, RawAudio, SongKey } from './types.js'

/**
 * Finds authorised audio for a recording that discovery named. Independent of discovery: it only gets a title, artists, album and length.
 * A candidate is used only if it is judged the SAME recording (no covers, remixes, live versions, other languages or other songs) AND
 * the audio host really serves audio. Full-length sources are preferred; a preview is returned separately and always labelled.
 */
export function createAudioResolver(cfg: Config, sources: AudioSource[] = audioSources(cfg), ytSearch?: (q: string, region: string) => Promise<{ ref: string; title: string; artist: string; duration: number }[]>) {
  const cache = new Cache(1000)
  async function best(src: AudioSource, key: SongKey, region: string, tried: AudioResolution['tried']): Promise<AudioChoice | null> {
    let cands: RawAudio[]
    try { cands = await src.find(key, { region }) } catch (e) { tried.push({ source: src.info.id, kind: src.info.kind, candidates: 0, matched: false, note: 'source unavailable' }); return null }
    const ranked = cands.map((c) => ({ c, v: judgeRecording(key, { id: c.id, title: c.title, artist: c.artist, duration: c.duration }) })).filter((x) => x.v.ok).sort((a, b) => b.v.score - a.v.score)
    if (!ranked.length) { tried.push({ source: src.info.id, kind: src.info.kind, candidates: cands.length, matched: false, note: cands.length ? 'no candidate is the same recording' : 'nothing found' }); return null }
    if (src.info.expiresInSec) {   // signed short-lived links: no probe now (it would use up a link); the link is minted when someone asks to play (see mint)
      const c = ranked[0].c
      tried.push({ source: src.info.id, kind: src.info.kind, candidates: cands.length, matched: true })
      return { source: src.info.id, ref: c.id, label: src.info.label, kind: src.info.kind, url: '', title: c.title, artist: c.artist, duration: c.duration, cors: false, seekable: true, quality: { format: 'mp3' }, probeMs: 0, verified: true, why: ranked[0].v.why }
    }
    for (const { c, v } of ranked.slice(0, 3)) {
      const url = await src.url(c); if (!url) continue
      try {
        const p = await probeAudio(url)
        tried.push({ source: src.info.id, kind: src.info.kind, candidates: cands.length, matched: true })
        return { source: src.info.id, label: src.info.label, kind: src.info.kind, url, title: c.title, artist: c.artist, duration: c.duration, seconds: src.info.kind === 'preview' ? 30 : undefined, cors: p.cors, seekable: p.seekable, probeMs: p.ms, quality: { format: p.mime.replace(/^audio\//, '').split(';')[0], kbps: p.total && c.duration > 40 && src.info.kind === 'full' ? Math.round(p.total * 8 / 1000 / c.duration) : undefined }, verified: true, why: v.why, attribution: c.license ? `Licence: ${c.license}` : undefined }
      } catch { /* the host did not serve it: try the next candidate */ }
    }
    tried.push({ source: src.info.id, kind: src.info.kind, candidates: cands.length, matched: true, note: 'matched but the audio host did not serve it' }); return null
  }
  return {
    sources,
    async resolve(key: SongKey, region: string, withEmbed = false, skip: string[] = []): Promise<AudioResolution> {
      const ck = `${key.title}|${key.artist}|${Math.round(key.duration / 2)}|${key.language ?? ''}|${region}|${withEmbed ? 'e' : ''}|${skip.join(',')}`.toLowerCase()
      const res = await cache.wrap(ck, 3600e3, async () => {
        const tried: AudioResolution['tried'] = []; const live = sources.filter((s) => s.configured() && !skip.includes(s.info.id))
        const run = (kind: 'full' | 'preview') => Promise.all(live.filter((s) => s.info.kind === kind).map((s) => best(s, key, region, tried)))
        const full = (await run('full')).find(Boolean) ?? null
        const preview = full ? null : (await run('preview')).find(Boolean) ?? null   // a preview is only looked up when no full recording exists
        let embed: AudioResolution['embed'] = undefined
        if (withEmbed && ytSearch) {
          embed = null
          const rows = await ytSearch(`${key.title} ${key.artist.split(',')[0]}`, region).catch(() => [])
          const best = rows.map((c) => ({ c, v: judgeRecording(key, { id: c.ref, title: c.title, artist: c.artist, duration: c.duration }) })).filter((x) => x.v.ok).sort((a, b) => b.v.score - a.v.score)[0]
          if (best) embed = { videoId: best.c.ref, title: best.c.title, artist: best.c.artist, duration: best.c.duration, why: best.v.why }
        }
        return { key, full, preview, embed, tried }
      })
      // A match from a source with short-lived links is remembered, but its link is minted now, for this request, and never cached.
      const f = res.full, src = f?.ref ? sources.find((s) => s.info.id === f.source && s.info.expiresInSec) : undefined
      if (!f || !src) return res
      try {
        const url = await src.url({ id: f.ref!, title: f.title, artist: f.artist, duration: f.duration }); if (!url) throw new Error('no link')
        const t = (await src.transport?.(url)) ?? { cors: false, seekable: true }
        return { ...res, full: { ...f, url, cors: t.cors, seekable: t.seekable, expiresAt: Date.now() + src.info.expiresInSec! * 1000 } }
      } catch { return skip.includes(src.info.id) ? { ...res, full: null } : this.resolve(key, region, withEmbed, [...skip, src.info.id]) }   // that source will not play it now: fall back to the others
    },
  }
}
export type AudioResolver = ReturnType<typeof createAudioResolver>
