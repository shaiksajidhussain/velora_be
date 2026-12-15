// Conformance check for an audio adapter: does it supply the exact recording, does the host serve real audio, can it seek,
// does the browser get CORS, how fast, and what quality. Usage: node scripts/adapter-check.mjs "Title" "Artist" duration
import { audioSources } from '../src/audio/sources.ts'
import { loadConfig } from '../src/config.ts'
import { judgeRecording } from '../src/match.ts'
import { probeAudio } from '../src/providers/verify.ts'
const [title, artist, dur] = process.argv.slice(2); const key = { title, artist, duration: +dur }
for (const s of audioSources(loadConfig())) {
  if (!s.configured()) { console.log(`${s.info.id}: NEEDS CREDENTIALS (not tested)`); continue }
  const t0 = Date.now(); let c = []; try { c = await s.find(key, { region: 'IN' }) } catch (e) { console.log(`${s.info.id}: search failed ${e.message}`); continue }
  const ms = Date.now() - t0, hit = c.map((x) => ({ x, v: judgeRecording(key, { id: x.id, title: x.title, artist: x.artist, duration: x.duration }) })).find((r) => r.v.ok)
  if (!hit) { console.log(`${s.info.id}: ${c.length} results in ${ms} ms, none is the same recording`); continue }
  const u = await s.url(hit.x); const p = await probeAudio(u).catch((e) => ({ err: e.message }))
  console.log(`${s.info.id}: MATCH "${hit.x.title}" - ${hit.x.artist} (${hit.x.duration}s) search ${ms} ms`, p.err ? `host: ${p.err}` : `host ${p.mime} cors=${p.cors} seekable=${p.seekable} first-byte ${p.ms} ms${p.total ? ` size ${(p.total / 1e6).toFixed(1)} MB ~${Math.round(p.total * 8 / 1000 / (s.info.kind === 'preview' ? 30 : hit.x.duration))} kbps` : ''}`)
}
