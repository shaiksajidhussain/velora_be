// Checks the YouTube Data API key in .env, one step at a time, and says exactly what is wrong. Never prints the key.
//   npm run check:youtube                       -> key valid? (1 quota unit)
//   npm run check:youtube -- "Itlu Arjuna Hai Re"   -> also one real search (100 units of the 10,000 daily) and a playability report
const key = process.env.YOUTUBE_API_KEY?.trim(); const q = process.argv[2]
const say = (ok, msg) => console.log((ok ? 'OK   ' : 'FAIL ') + msg)
if (!key) { say(false, 'YOUTUBE_API_KEY is empty. Put the key in velora_be/.env (see steps in REPORT-YOUTUBE.md), then run this again.'); process.exit(1) }
const api = async (path, params) => { const u = new URL('https://www.googleapis.com/youtube/v3/' + path); for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v); u.searchParams.set('key', key); const r = await fetch(u); return { status: r.status, j: await r.json().catch(() => ({})) } }
const why = (e) => { const r = e?.errors?.[0]?.reason, m = e?.message ?? ''
  if (r === 'keyInvalid' || /API key not valid/i.test(m)) return 'Google says the key is not valid. Re-copy it from Credentials (no spaces or quotes).'
  if (r === 'accessNotConfigured' || /has not been used|is disabled/i.test(m)) return 'The key is fine but "YouTube Data API v3" is not enabled for its project. Enable it in the Library (step 3).'
  if (r === 'ipRefererBlocked' || /referer|IP address/i.test(m)) return 'The key is restricted to websites/IPs. A server key must have "Application restrictions: None" (or this machine\'s IP).'
  if (/quota/i.test(r ?? '') || /quota/i.test(m)) return 'Quota used up for today (resets midnight Pacific).'
  return `${r ?? 'error'}: ${m.slice(0, 160)}` }
const t = await api('videos', { part: 'id', id: 'dQw4w9WgXcQ' })
if (t.status !== 200) { say(false, why(t.j.error)); process.exit(1) }
say(true, 'Key accepted by the YouTube Data API v3 (videos.list, 1 unit).')
if (!q) process.exit(0)
const s = await api('search', { part: 'snippet', type: 'video', videoCategoryId: '10', videoEmbeddable: 'true', maxResults: '10', q, regionCode: 'IN' })
if (s.status !== 200) { say(false, 'search.list: ' + why(s.j.error)); process.exit(1) }
const ids = (s.j.items ?? []).map((x) => x.id.videoId)
const v = await api('videos', { part: 'snippet,contentDetails,status', id: ids.join(',') })
console.log(`\nSearch "${q}" (metadata only, 101 units): ${ids.length} results`)
for (const x of v.j.items ?? []) {
  const rr = x.contentDetails.regionRestriction, blocked = rr?.blocked?.includes('IN') || (rr?.allowed && !rr.allowed.includes('IN'))
  const o = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + x.id)).then((r) => r.status).catch(() => 0)
  console.log(`  ${x.id}  ${x.contentDetails.duration.padEnd(9)} embeddable=${x.status.embeddable}  blockedInIN=${!!blocked}  oEmbed=${o}  ${x.snippet.title.slice(0, 60)} — ${x.snippet.channelTitle}`)
}
console.log('\nMetadata only. Whether a video really PLAYS is decided by YouTube\'s own player (visible video, no background play).')
