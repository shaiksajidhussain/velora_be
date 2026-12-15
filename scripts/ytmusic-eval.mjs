// Accuracy, latency and reliability of the experimental YouTube Music (InnerTube) provider through velora_be. Metadata only;
// "embed ok" below is the keyless oEmbed check (may this video be embedded?), NOT proof that it plays (that is the browser test).
const B = process.env.BE ?? 'http://127.0.0.1:8787'
const get = async (p) => { const t = Date.now(); const r = await fetch(B + p).catch(() => null); const j = r ? await r.json().catch(() => null) : null; return { s: r?.status ?? 0, j, ms: Date.now() - t } }
const stat = (a) => { const s = [...a].sort((x, y) => x - y); return { min: s[0], median: s[Math.floor(s.length / 2)], max: s[s.length - 1] } }
const rows = []
const songs = [
  { q: 'Itlu Arjuna', expect: /itllu|itlu|arjuna/i, field: 'album' },
  { q: 'Hai Re', expect: /^hai re/i, field: 'title' },
  { q: 'Hai Re Itlu Arjuna', expect: /^hai re/i, field: 'title' },
  { q: 'Chinni Chinni', expect: /chinni chinni/i, field: 'title' },
  { q: 'Yellow Chunni', expect: /yellow chunni/i, field: 'title' },
  { q: 'Chinni Chinni Itlu Arjuna', expect: /chinni chinni/i, field: 'title' },
  { q: 'Yellow Chunni Itlu Arjuna', expect: /yellow chunni/i, field: 'title' },
]
console.log('== SONG SEARCH (5 uncached runs each: limits 10..14 avoid the backend cache)')
for (const t of songs) {
  const ms = [], errs = []; let top1 = false, top3 = false, first
  for (let i = 0; i < 5; i++) {
    const r = await get(`/v1/search?q=${encodeURIComponent(t.q)}&providers=ytmusic&limit=${10 + i}&region=IN`)
    if (r.s !== 200) { errs.push(r.s); continue }
    ms.push(r.ms); const tr = r.j.byProvider.ytmusic ?? []; first ??= tr
    if (i === 0) { top1 = t.expect.test(tr[0]?.[t.field] ?? ''); top3 = tr.slice(0, 3).some((x) => t.expect.test(x[t.field] ?? '')) }
  }
  const emb = []; for (const tr of (first ?? []).slice(0, 3)) { const p = await get(`/v1/playback/${encodeURIComponent(tr.id)}?region=IN`); emb.push(p.s === 200 ? 'embed-ok' : 'blocked:' + (p.j?.error?.message ?? p.s).slice(0, 40)) }
  const r = { q: t.q, top1, top3, ok: ms.length, fail: errs.length, latency: ms.length ? stat(ms) : null, top: (first ?? []).slice(0, 3).map((x) => `${x.title} — ${x.artist} [${x.album ?? '-'}] ${x.duration}s`), embedCheck: emb }
  rows.push(r); console.log(JSON.stringify(r, null, 1))
}
console.log('== TRENDING / LANGUAGE')
for (const [label, path] of [['Telugu', '/v1/trending?providers=ytmusic&language=telugu&region=IN&limit=15'], ['Tamil', '/v1/trending?providers=ytmusic&language=tamil&region=IN&limit=15'], ['Hindi', '/v1/trending?providers=ytmusic&language=hindi&region=IN&limit=15'], ['International (US)', '/v1/trending?providers=ytmusic&region=US&limit=15'], ['India region chart', '/v1/trending?providers=ytmusic&region=IN&limit=15'], ['Korean', '/v1/trending?providers=ytmusic&language=korean&region=KR&limit=15']]) {
  const r = await get(path); const items = r.j?.shelves?.[0]?.items ?? []
  const emb = []; for (const tr of items.slice(0, 5)) { const p = await get(`/v1/playback/${encodeURIComponent(tr.id)}?region=IN`); emb.push(p.s === 200) }
  const o = { label, status: r.s, ms: r.ms, shelf: r.j?.shelves?.[0]?.title, count: items.length, withArt: items.filter((x) => x.art).length, withDuration: items.filter((x) => x.duration > 0).length, embedOkTop5: `${emb.filter(Boolean).length}/${emb.length}`, sample: items.slice(0, 6).map((x) => `${x.title} — ${x.artist}`) }
  rows.push(o); console.log(JSON.stringify(o, null, 1))
}
console.log('== OTHER ENDPOINTS (Hai Re)')
const hr = (await get('/v1/search?q=Hai%20Re%20Itlu%20Arjuna&providers=ytmusic&collections=1&region=IN')).j
const tr = hr.byProvider.ytmusic[0]
const checks = {
  suggestions: (await get('/v1/suggest?q=hai%20re&region=IN')).j?.suggestions,
  collections: { albums: hr.albums.slice(0, 3).map((a) => a.title), artists: hr.artists.slice(0, 3).map((a) => a.name), playlists: hr.playlists.slice(0, 3).map((a) => a.title) },
}
const alb = (await get(`/v1/albums/${encodeURIComponent(hr.albums.find((a) => a.id.startsWith('ytmusic'))?.id ?? '')}`)).j?.album; checks.album = alb && { title: alb.title, artist: alb.artist, year: alb.year, tracks: alb.tracks.map((t) => t.title), art: !!alb.art }
const art = (await get(`/v1/artists/${encodeURIComponent(hr.artists[0]?.id ?? '')}`)).j?.artist; checks.artist = art && { name: art.name, topSongs: art.tracks.length, albums: art.albums?.length, art: !!art.art }
const pl = (await get(`/v1/playlists/${encodeURIComponent(hr.playlists[0]?.id ?? '')}`)).j?.playlist; checks.playlist = pl && { title: pl.title, tracks: pl.tracks.length }
checks.track = (await get(`/v1/tracks/${encodeURIComponent(tr.id)}`)).j?.track?.title
checks.related = (await get(`/v1/tracks/${encodeURIComponent(tr.id)}/related?limit=8`)).j?.tracks?.map((t) => `${t.title} — ${t.artist}`)
const home = (await get('/v1/home?region=IN')).j; checks.home = home?.shelves?.map((s) => `${s.title} (${s.items.length} songs, ${s.collections?.length ?? 0} albums/playlists)`)
checks.lyrics = (await get(`/v1/lyrics?title=${encodeURIComponent(tr.title)}&artist=${encodeURIComponent(tr.artist.split(',')[0])}&duration=${tr.duration}`)).j?.lyrics?.synced?.length
console.log(JSON.stringify(checks, null, 1))
import('node:fs').then((fs) => fs.writeFileSync(new URL('./ytmusic-results.json', import.meta.url), JSON.stringify({ rows, checks }, null, 1)))
