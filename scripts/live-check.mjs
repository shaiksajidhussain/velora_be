// Live check against real providers: a search hit is NOT counted as playable until the backend verifies the audio
// and this script itself fetches the file's first and last bytes and sizes it against the track's stated length.
const B = process.env.BE ?? 'http://127.0.0.1:8787'
const queries = ['tum hi ho', 'arijit singh', 'ar rahman', 'kesariya', 'butta bomma', 'srivalli', 'ala vaikunthapurramuloo', 'anirudh ravichander', 'vaathi coming', 'kanmani anbodu', 'jimikki kammal', 'lalettan malayalam', 'diljit dosanjh', 'sidhu moose wala', 'bts dynamite', 'blackpink', 'ed sheeran', 'taylor swift', 'the weeknd', 'dua lipa', 'lofi hip hop', 'chill beats', 'acoustic guitar', 'piano', 'electronic', 'ambient', 'indie rock', 'jazz', 'bollywood', 'tamil melody']
const get = async (p) => { const r = await fetch(B + p).catch(() => null); return r ? { s: r.status, j: await r.json().catch(() => null) } : { s: 0, j: null } }
const rows = []
for (const q of queries) {
  const { j } = await get(`/v1/search?q=${encodeURIComponent(q)}&limit=6&region=IN`)
  const by = j?.byProvider ?? {}
  for (const prov of ['audius', 'itunes']) for (const t of (by[prov] ?? []).slice(0, 3)) {
    const r = { q, provider: prov, id: t.id, title: t.title, duration: t.duration }
    const p = await get(`/v1/playback/${encodeURIComponent(t.id)}?region=IN`)
    r.playbackStatus = p.s; r.kind = p.j?.playback?.kind; r.error = p.j?.error?.code
    if (p.j?.playback?.url) {
      const head = await fetch(p.j.playback.url, { headers: { range: 'bytes=0-65535' } }).catch(() => null)
      const total = Number(/\/(\d+)$/.exec(head?.headers.get('content-range') ?? '')?.[1] ?? head?.headers.get('content-length') ?? 0)
      const got = head ? (await head.arrayBuffer()).byteLength : 0
      const tail = await fetch(p.j.playback.url, { headers: { range: `bytes=${Math.max(0, total - 2048)}-${total - 1}` } }).catch(() => null)
      r.mime = head?.headers.get('content-type'); r.firstBytes = got; r.totalBytes = total; r.tailOk = !!tail && (tail.status === 206 || tail.status === 200); await tail?.body?.cancel()
      r.kBps = total && t.duration ? Math.round(total / t.duration / 1000 * 10) / 10 : null
      r.playableOk = got > 1000 && r.tailOk && (p.j.playback.fullLength ? (total / 1000 > t.duration * 8) : total > 100000)  // >=64 kbps equivalent for full tracks
    } else r.playableOk = false
    rows.push(r)
  }
}
const sum = (prov) => { const x = rows.filter((r) => r.provider === prov); const ok = x.filter((r) => r.playableOk); return { tested: x.length, playable: ok.length, pct: x.length ? Math.round(ok.length / x.length * 100) : 0, failed: x.filter((r) => !r.playableOk).map((r) => `${r.title} [${r.error ?? r.playbackStatus}]`).slice(0, 8) } }
const queriesWithAudius = queries.filter((q) => rows.some((r) => r.q === q && r.provider === 'audius')).length
console.log(JSON.stringify({ queries: queries.length, queriesWithAnyAudiusResult: queriesWithAudius, audius: sum('audius'), itunes: sum('itunes'),
  fullLengthSample: rows.filter((r) => r.provider === 'audius' && r.playableOk).slice(0, 5).map((r) => ({ title: r.title, seconds: r.duration, MB: +(r.totalBytes / 1e6).toFixed(1), kBps: r.kBps, mime: r.mime })) }, null, 1))
import { writeFileSync } from 'node:fs'; writeFileSync(new URL('./live-results.json', import.meta.url), JSON.stringify(rows, null, 1))
