// For songs YouTube Music returns, can an authorised audio source supply the SAME recording? Counts per source.
const B = 'http://127.0.0.1:8787'
const j = async (p) => { try { return await (await fetch(B + p)).json() } catch { return {} } }
const qs = ['Itlu Arjuna', 'Hai Re Itlu Arjuna', 'Chinni Chinni Itlu Arjuna', 'Yellow Chunni', 'Butta Bomma', 'Naatu Naatu', 'Srivalli', 'Vaathi Coming', 'Kanmani Anbodu', 'Arabic Kuthu', 'Tum Hi Ho', 'Kesariya', 'Apna Bana Le', 'Chaleya', 'Shape of You', 'Blinding Lights', 'Levitating', 'Flowers Miley Cyrus', 'Believer Imagine Dragons', 'Calm Down Rema']
const trend = []; for (const l of ['telugu', 'tamil', 'hindi']) for (const t of ((await j(`/v1/trending?language=${l}&region=IN&limit=8`)).tracks ?? []).slice(0, 8)) trend.push(t)
const items = []
for (const q of qs) { const t = (await j(`/v1/search?q=${encodeURIComponent(q)}&providers=ytmusic&limit=1&region=IN`)).tracks?.[0]; if (t) items.push(t) }
items.push(...trend)
const rows = []; const per = {}
for (const t of items) {
  const r = await j(`/v1/audio/resolve?title=${encodeURIComponent(t.title)}&artist=${encodeURIComponent(t.artist)}&duration=${t.duration}&region=IN`)
  const hit = r.full ?? r.preview
  for (const x of r.tried ?? []) { per[x.source] ??= { matched: 0, tried: 0 }; per[x.source].tried++; if (x.matched) per[x.source].matched++ }
  rows.push({ song: `${t.title} — ${t.artist}`, dur: t.duration, full: r.full ? `${r.full.label}: ${r.full.title} — ${r.full.artist}` : null, preview: r.preview ? `${r.preview.label}: ${r.preview.title} — ${r.preview.artist} (${r.preview.duration}s)` : null })
}
const full = rows.filter((r) => r.full).length, prev = rows.filter((r) => !r.full && r.preview).length
console.log(JSON.stringify({ songs: rows.length, fullLength: full, previewOnly: prev, none: rows.length - full - prev, perSource: per, rows }, null, 1))
