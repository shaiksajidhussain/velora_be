// LOCAL TEST DOUBLE for the Audiomack Data API. Not Audiomack: it checks the OAuth 1.0a signature, serves a small catalogue and hands out
// signed, 10-second stream links to generated test tones (full-length WAV, partial-content ranges, CORS on). Used to test VELORA's handling of
// expiring links, seeking, crossfade and recovery without real credentials. Run: npx tsx scripts/audiomack-mock.ts
import http from 'node:http'
import { oauthSign } from '../src/oauth1.ts'

const KEY = 'mock-key', SECRET = 'mock-secret', PORT = Number(process.env.MOCK_PORT ?? 8899), TTL = Number(process.env.MOCK_TTL ?? 10) * 1000, CORS = process.env.MOCK_CORS !== '0', CHUNK = Number(process.env.MOCK_CHUNK ?? 262144)
const LEN = 100, RATE = 22050
const SONGS = [
  { id: '1001', title: 'Butta Bomma', artist: 'Armaan Malik', n: 0 }, { id: '1002', title: 'Why This Kolaveri Di', artist: 'Dhanush', n: 2 },
  { id: '1003', title: 'Tum Hi Ho', artist: 'Arijit Singh', n: 4 }, { id: '1004', title: 'Jimikki Kammal', artist: 'Vineeth Sreenivasan', n: 5 },
  { id: '1005', title: 'Blinding Lights', artist: 'The Weeknd', n: 7 },
  { id: '2001', title: 'Tum Hi Ho (Remix)', artist: 'DJ Someone', n: 1, len: LEN }, { id: '2002', title: 'Butta Bomma (Cover)', artist: 'A Fan', n: 3, len: LEN },
  { id: '2003', title: 'Tum Hi Ho', artist: 'Karaoke Studio', n: 6, len: 240 }, { id: '2004', title: 'Blinding Lights', artist: 'The Weeknd', n: 8, len: 190 },
]
const wavs = new Map<string, Buffer>()
function wav(s: typeof SONGS[number]): Buffer {
  const hit = wavs.get(s.id); if (hit) return hit
  const secs = s.len ?? LEN, n = secs * RATE, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  const scale = [0, 2, 4, 5, 7, 9, 11, 12], root = 196 * 2 ** (s.n / 12)
  for (let i = 0; i < n; i++) { const t = i / RATE, step = Math.floor(t * 2) % 8, f = root * 2 ** (scale[step] / 12), env = Math.min(1, ((t * 2) % 1) * 12) * (1 - ((t * 2) % 1) * 0.6); b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * f * t) * 9000 * env), 44 + i * 2) }
  wavs.set(s.id, b); return b
}
const meta = (s: typeof SONGS[number]) => ({ id: s.id, title: s.title, artist: s.artist, uploader: { name: s.artist, url_slug: s.artist.toLowerCase().replace(/\W+/g, '-'), verified: true }, image: `http://127.0.0.1:${PORT}/art.svg`, duration: String(s.len ?? LEN), type: 'song', genre: 'other', streaming_url_timeout: TTL / 1000 })
export const log = { api: 0, plays: 0, streams: 0, denied: 0 }
const cors = (h: http.OutgoingHttpHeaders = {}) => CORS ? { ...h, 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Range, Accept-Ranges, Content-Length', 'access-control-allow-headers': 'range, authorization, content-type' } : h

function verify(req: http.IncomingMessage, url: URL, body: string): boolean {
  const a = req.headers.authorization ?? ''; const kv = Object.fromEntries([...a.matchAll(/(oauth_\w+)="([^"]*)"/g)].map((m) => [m[1], decodeURIComponent(m[2])]))
  if (kv.oauth_consumer_key !== KEY || kv.oauth_signature_method !== 'HMAC-SHA1') return false
  const params = req.method === 'POST' ? Object.fromEntries(new URLSearchParams(body)) : undefined
  const full = `http://${req.headers.host}${url.pathname}${url.search}`.replace(/^http:\/\//, 'https://')   // signed against the https URL the backend was told to use
  const again = oauthSign({ method: req.method!, url: full.replace('https://', 'http://'), params, consumerKey: KEY, consumerSecret: SECRET, nonce: kv.oauth_nonce, timestamp: Number(kv.oauth_timestamp) })
  return again.signature === kv.oauth_signature
}
http.createServer(async (req, res) => {
  const url = new URL(req.url!, `http://${req.headers.host}`)
  if (req.method === 'OPTIONS') { res.writeHead(204, cors()); return res.end() }
  const json = (code: number, v: unknown) => { res.writeHead(code, cors({ 'content-type': 'application/json' })); res.end(JSON.stringify(v)) }
  if (url.pathname === '/_log') return json(200, log)
  if (url.pathname === '/art.svg') { res.writeHead(200, cors({ 'content-type': 'image/svg+xml' })); return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#3a2a6a"/></svg>') }
  const st = /^\/stream\/(\d+)\.wav$/.exec(url.pathname)
  if (st) {   // the audio host: signed link, valid for TTL, ranges answered in chunks like a CDN under load, CORS on
    const song = SONGS.find((s) => s.id === st[1]); const exp = Number(url.searchParams.get('Expires')) * 1000
    if (!song || !exp || Date.now() > exp) { log.denied++; res.writeHead(403, cors({ 'content-type': 'application/xml' })); return res.end('<Error>Expired</Error>') }
    log.streams++; const buf = wav(song), m = /bytes=(\d*)-(\d*)/.exec(String(req.headers.range ?? ''))
    if (!m) { res.writeHead(200, cors({ 'content-type': 'audio/wav', 'content-length': buf.length, 'accept-ranges': 'bytes' })); return res.end(buf) }
    const a = m[1] ? Number(m[1]) : 0, b = Math.min(m[2] ? Number(m[2]) : buf.length - 1, a + CHUNK - 1, buf.length - 1)
    res.writeHead(206, cors({ 'content-type': 'audio/wav', 'content-range': `bytes ${a}-${b}/${buf.length}`, 'content-length': b - a + 1, 'accept-ranges': 'bytes' })); return res.end(buf.subarray(a, b + 1))
  }
  const body = await new Promise<string>((ok) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => ok(s)) })
  if (url.pathname === '/search_autosuggest' || url.pathname.startsWith('/v1/')) {
    log.api++
    if (!verify(req, url, body)) return json(401, { errorcode: 1003, message: 'Invalid OAuth signature' })
    const q = (url.searchParams.get('q') ?? '').toLowerCase()
    if (url.pathname === '/search_autosuggest') return json(200, { results: SONGS.filter((s) => s.title.toLowerCase().includes(q)).slice(0, 5).map((s) => s.title) })
    if (url.pathname === '/v1/search') return json(200, { results: SONGS.filter((s) => !q || (s.title + ' ' + s.artist).toLowerCase().includes(q.split(' ')[0])).map(meta), count: SONGS.length })
    if (url.pathname === '/v1/music/trending') return json(200, { results: SONGS.slice(0, 5).map(meta), count: 5 })
    const play = /^\/v1\/music\/(\d+)\/play$/.exec(url.pathname)
    if (play && req.method === 'POST') { const s = SONGS.find((x) => x.id === play[1]); if (!s) return json(404, { errorcode: 1002 }); log.plays++
      return json(200, `http://127.0.0.1:${PORT}/stream/${s.id}.wav?Expires=${Math.floor((Date.now() + TTL) / 1000)}&Signature=mock&Key-Pair-Id=mock`) }
    const one = /^\/v1\/music\/(\d+)$/.exec(url.pathname); if (one) { const s = SONGS.find((x) => x.id === one[1]); return s ? json(200, { results: meta(s) }) : json(404, { errorcode: 1002 }) }
  }
  json(404, { errorcode: 1000, message: 'unknown' })
}).listen(PORT, '127.0.0.1', () => console.log(`audiomack mock on http://127.0.0.1:${PORT} (links valid ${TTL / 1000}s, cors ${CORS})`))
