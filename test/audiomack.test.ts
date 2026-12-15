import { describe, it, expect, vi, afterEach } from 'vitest'
import { oauthSign } from '../src/oauth1.js'
import { audiomack, audiomackClient } from '../src/providers/audiomack.js'
import { audioSources } from '../src/audio/sources.js'
import { createAudioResolver } from '../src/audio/resolver.js'
import { loadConfig } from '../src/config.js'

afterEach(() => vi.unstubAllGlobals())
const env = { AUDIOMACK_CONSUMER_KEY: 'test-key', AUDIOMACK_CONSUMER_SECRET: 'test-secret-DO-NOT-LEAK', AUDIOMACK_API_BASE: 'https://api.test/v1' }
const song = (o: any = {}) => ({ id: '111', title: 'Blinding Lights', artist: 'The Weeknd', uploader: { name: 'The Weeknd' }, image: 'https://i/x.jpg', duration: '200', type: 'song', ...o })

describe('OAuth 1.0a signing', () => {
  it('matches the published RFC 5849-style example (HMAC-SHA1)', () => {
    // The documented worked example for signing a POST with query and body parameters.
    const r = oauthSign({ method: 'POST', url: 'https://api.twitter.com/1.1/statuses/update.json?include_entities=true', params: { status: 'Hello Ladies + Gentlemen, a signed OAuth request!' },
      consumerKey: 'xvz1evFS4wEEPTGEFPHBog', consumerSecret: 'kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw', token: '370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb',
      tokenSecret: 'LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE', nonce: 'kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg', timestamp: 1318622958 })
    expect(r.signature).toBe('hCtSmYh+iHYCEqBWrE7C7hYmtUk=')
  })
})

describe('Audiomack client and provider', () => {
  const api = (handler: (url: URL, init: any) => any) => vi.fn(async (u: any, init: any) => { const r = handler(new URL(String(u)), init); return r instanceof Response ? r : new Response(JSON.stringify(r), { status: 200 }) })
  it('is not configured without credentials and never calls out', async () => {
    const f = vi.fn(); vi.stubGlobal('fetch', f)
    const p = audiomack(loadConfig({})); expect(p.configured()).toBe(false)
    await expect(p.metadata!.search('x', { region: 'US', limit: 3 })).rejects.toThrow(/needs AUDIOMACK/); expect(f).not.toHaveBeenCalled()
  })
  it('signs every request, keeps the secret out of it, and maps search results (unplayable ones dropped)', async () => {
    const f = api(() => ({ results: [song(), song({ id: '2', status: 'unplayable' }), song({ id: '3', type: 'album' })], count: 3 })); vi.stubGlobal('fetch', f)
    const p = audiomack(loadConfig(env)); const t = await p.metadata!.search('blinding lights', { region: 'US', limit: 5 })
    expect(t).toEqual([expect.objectContaining({ id: 'audiomack:111', provider: 'audiomack', title: 'Blinding Lights', artist: 'The Weeknd', duration: 200, playback: 'full' })])
    const [url, init] = f.mock.calls[0] as any; expect(String(url)).toContain('/search?'); expect(String(url)).toContain('show=songs')
    expect(init.headers.authorization).toMatch(/^OAuth /); expect(init.headers.authorization).toContain('oauth_consumer_key="test-key"'); expect(init.headers.authorization).toContain('HMAC-SHA1')
    expect(JSON.stringify([String(url), init])).not.toContain('DO-NOT-LEAK')
  })
  it('requests a stream link with POST /music/:id/play (session, hq) and reports its short lifetime', async () => {
    const f = vi.fn(async (u: any, init: any) => String(u).includes('/play') ? new Response('"https://songs.test/streaming/a.mp3?Expires=1&Signature=s"', { status: 200 }) : new Response(new Uint8Array([1, 2]), { status: 206, headers: { 'content-type': 'audio/mpeg', 'content-range': 'bytes 0-1/4000000', 'access-control-allow-origin': '*' } }))
    vi.stubGlobal('fetch', f)
    const p = audiomack(loadConfig(env)); const info = await p.playback!.resolve('111', { region: 'US' })
    expect(info).toMatchObject({ kind: 'audio', provider: 'audiomack', url: expect.stringContaining('songs.test/streaming'), fullLength: true, expiresInSec: 10, cors: true, seekable: true })
    const [u, init] = f.mock.calls[0] as any; expect(init.method).toBe('POST'); expect(String(u)).toContain('/music/111/play'); expect(String(init.body)).toMatch(/session=.+&hq=1|hq=1&session=|session=/); expect(String(init.body)).toContain('hq=1')
    expect(p.expiringUrls).toBe(true)
  })
  it('falls back to normal quality when high quality is refused, and a rejected key gives a clear error without the secret', async () => {
    let n = 0; vi.stubGlobal('fetch', vi.fn(async (u: any, init: any) => { if (String(u).includes('/play')) { n++; return String(init.body).includes('hq=1') ? new Response('{}', { status: 403 }) : new Response('"https://songs.test/s.mp3"', { status: 200 }) } return new Response(new Uint8Array([1, 2]), { status: 206, headers: { 'content-type': 'audio/mpeg' } }) }))
    const c = audiomackClient(loadConfig(env)); expect((await c.streamUrl('9')).hq).toBe(false); expect(n).toBe(2)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"errorcode":1003}', { status: 401 })))
    const e = await audiomackClient(loadConfig(env)).search('x', 3).catch((x) => x); expect(String(e.message)).toMatch(/rejected the consumer key/); expect(String(e.message)).not.toContain('DO-NOT-LEAK')
  })
})

describe('Audiomack in the audio resolver', () => {
  it('judges the exact recording, mints a fresh link per request, never caches it, and falls back when a link cannot be minted', async () => {
    let plays = 0, failPlay = false
    vi.stubGlobal('fetch', vi.fn(async (u: any, init: any) => {
      const s = String(u)
      if (s.includes('/search')) return new Response(JSON.stringify({ results: [song({ id: 'cover', title: 'Blinding Lights (Cover)', artist: 'Someone', duration: '200' }), song({ id: 'live', title: 'Blinding Lights (Live)', duration: '230' }), song()] }), { status: 200 })
      if (s.includes('/play')) { plays++; return failPlay ? new Response('{}', { status: 500 }) : new Response(`"https://songs.test/streaming/${plays}.mp3"`, { status: 200 }) }
      return new Response(new Uint8Array([1, 2]), { status: 206, headers: { 'content-type': 'audio/mpeg', 'content-range': 'bytes 0-1/5000000', 'access-control-allow-origin': '*' } })
    }))
    const cfg = loadConfig(env); const am = audiomackClient(cfg)
    const r = createAudioResolver(cfg, audioSources(cfg, am, { audiomack: true }).filter((s) => s.info.id === 'audiomack'))
    const key = { title: 'Blinding Lights', artist: 'The Weeknd', duration: 200 }
    const a = await r.resolve(key, 'US'); expect(a.full).toMatchObject({ source: 'audiomack', ref: '111', cors: true, seekable: true }); expect(a.full!.url).toContain('/1.mp3'); expect(a.full!.expiresAt!).toBeGreaterThan(Date.now())
    const b = await r.resolve(key, 'US'); expect(b.full!.url).toContain('/2.mp3'); expect(plays).toBe(2)   // the match is cached, the link is not
    expect(a.tried.find((t) => t.source === 'audiomack')).toMatchObject({ matched: true })
    failPlay = true; const c = await r.resolve(key, 'US'); expect(c.full).toBeNull()   // link cannot be minted: no stale link is served
  })
  it('rejects a different version or length (exact-recording rule)', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: any) => String(u).includes('/search') ? new Response(JSON.stringify({ results: [song({ id: 'a', duration: '260' }), song({ id: 'b', title: 'Blinding Lights (Remix)' })] }), { status: 200 }) : new Response('"x"', { status: 200 })))
    const cfg = loadConfig(env); const r = createAudioResolver(cfg, audioSources(cfg, audiomackClient(cfg), { audiomack: true }).filter((s) => s.info.id === 'audiomack'))
    const res = await r.resolve({ title: 'Blinding Lights', artist: 'The Weeknd', duration: 200 }, 'US'); expect(res.full).toBeNull()
  })
})
