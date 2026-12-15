// 50+ recordings across languages, named by YouTube Music discovery; what can an AUTHORISED audio source supply for that exact recording?
// Only permitted providers are called (Audius, Internet Archive, Jamendo if keyed, Apple + Deezer previews). No JioSaavn / Tidal-proxy / extraction.
const B = 'http://127.0.0.1:8787'
const j = async (p) => { try { return await (await fetch(B + p)).json() } catch { return {} } }
const L = {
  named: ['Alaakaa Loova', 'Hai Re Itlu Arjuna', 'Chinni Chinni Itlu Arjuna', 'Yellow Chunni Itlu Arjuna', 'Lose My Mind Don Toliver', 'Tum Hi Ho Arijit Singh', 'Gehra Hua Dhurandhar'],
  malayalam: ['Jimikki Kammal', 'Kudukku Pottiya', 'Aaradhike Ambili', 'Manike Mage Hithe Malayalam', 'Entammede Jimikki Kammal'],
  korean: ['Dynamite BTS', 'How You Like That BLACKPINK', 'Seven Jungkook', 'Super Shy NewJeans', 'Love Dive IVE', 'Cupid FIFTY FIFTY'],
  international: ['Blinding Lights The Weeknd', 'Flowers Miley Cyrus', 'As It Was Harry Styles', 'Anti-Hero Taylor Swift', 'Espresso Sabrina Carpenter', 'Starboy The Weeknd', 'Uptown Funk Bruno Mars', 'Someone Like You Adele', 'bad guy Billie Eilish', 'Sunflower Post Malone', 'Shape of You Ed Sheeran', 'Believer Imagine Dragons'],
}
const items = []
for (const [lang, qs] of Object.entries(process.env.ONLY_TRENDING ? { named: ['Alaakaa Loova Sai Abhyankkar', 'Alaka Loova', 'Alaakaa Loova OM Chapter 1'] } : L)) for (const q of qs) { const t = (await j(`/v1/search?q=${encodeURIComponent(q)}&providers=ytmusic&limit=1&region=IN`)).tracks?.[0]; if (t) items.push({ lang, q, t }) }
for (const lang of ['telugu', 'tamil', 'hindi']) for (const t of ((await j(`/v1/trending?language=${lang}&region=IN&limit=10`)).shelves ?? []).flatMap((x) => x.items ?? []).filter((x) => x.provider === 'ytmusic').slice(0, 8)) items.push({ lang: lang + '-trending', q: t.title, t })
const rows = []
for (const { lang, q, t } of items) {
  const r = await j(`/v1/audio/resolve?title=${encodeURIComponent(t.title)}&artist=${encodeURIComponent(t.artist)}&duration=${t.duration}&region=IN`)
  rows.push({ lang, q, song: `${t.title} — ${t.artist}`, dur: t.duration, full: r.full ? `${r.full.label}: ${r.full.title} — ${r.full.artist}` : null, preview: r.preview ? `${r.preview.label}: ${r.preview.title}` : null, tried: r.tried })
}
const by = {}; for (const r of rows) { const k = r.lang.replace('-trending', ''); by[k] ??= { n: 0, full: 0, preview: 0, none: 0 }; by[k].n++; r.full ? by[k].full++ : r.preview ? by[k].preview++ : by[k].none++ }
const src = {}; for (const r of rows) for (const x of r.tried ?? []) { src[x.source] ??= { asked: 0, exactMatch: 0 }; src[x.source].asked++; if (x.matched) src[x.source].exactMatch++ }
console.log(JSON.stringify({ songs: rows.length, full: rows.filter((r) => r.full).length, previewOnly: rows.filter((r) => !r.full && r.preview).length, none: rows.filter((r) => !r.full && !r.preview).length, byLanguage: by, bySource: src, rows }, null, 1))
