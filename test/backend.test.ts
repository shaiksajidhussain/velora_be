import { describe, it, expect, vi, afterEach } from 'vitest'
import { Cache } from '../src/cache.js'
import { loadConfig } from '../src/config.js'
import { buildApp } from '../src/app.js'
import { youtube } from '../src/providers/youtube.js'
import { parseLrc } from '../src/providers/lrclib.js'

const cfg = (o: Record<string, string> = {}) => loadConfig({ LOG_LEVEL: 'silent', ...o } as any)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
afterEach(() => vi.unstubAllGlobals())

describe('cache', () => {
  it('runs a load once for concurrent callers and serves stale data when the provider fails', async () => {
    const c = new Cache(); let n = 0
    const load = async () => { n++; await new Promise((r) => setTimeout(r, 10)); return n }
    expect(await Promise.all([c.wrap('k', 1000, load), c.wrap('k', 1000, load)])).toEqual([1, 1])
    await new Promise((r) => setTimeout(r, 5))
    expect(await c.wrap('k', 1, async () => { throw new Error('down') })).toBe(1)   // expired, load fails -> stale
    expect(c.stale).toBe(1)
  })
  it('caps its size', () => { const c = new Cache(3); for (let i = 0; i < 10; i++) c.set('k' + i, i); expect(c.size).toBe(3) })
})

describe('lyrics parsing', () => { it('reads LRC timestamps and skips empty lines', () => expect(parseLrc('[00:11.20] a\n[01:02.5]\n[01:03.50] b')).toEqual([{ time: 11.2, text: 'a' }, { time: 63.5, text: 'b' }])) })

describe('youtube provider (official API, mocked HTTP)', () => {
  const video = (id: string, over: any = {}) => ({ id, snippet: { title: 'Song ' + id, channelTitle: 'Artist - Topic', thumbnails: { high: { url: 'x' } } }, contentDetails: { duration: 'PT3M20S' }, status: { embeddable: true }, ...over })
  it('is unconfigured without a key and never calls out', async () => {
    const f = vi.fn(); vi.stubGlobal('fetch', f); const p = youtube(cfg())
    expect(p.configured()).toBe(false); await expect(p.metadata!.search('x y', { region: 'US', limit: 5 })).rejects.toMatchObject({ code: 'not-configured' }); expect(f).not.toHaveBeenCalled()
  })
  it('drops videos that cannot be embedded or are blocked in the region, keeps the key out of results', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: URL) => String(u).includes('/search') ? json({ items: [{ id: { videoId: 'a' } }, { id: { videoId: 'b' } }, { id: { videoId: 'c' } }] })
      : json({ items: [video('a'), video('b', { status: { embeddable: false } }), video('c', { contentDetails: { duration: 'PT3M', regionRestriction: { blocked: ['IN'] } } })] })))
    const p = youtube(cfg({ YOUTUBE_API_KEY: 'SECRETKEY' })); const r = await p.metadata!.search('hello world', { region: 'IN', limit: 10 })
    expect(r.map((t) => t.ref)).toEqual(['a']); expect(JSON.stringify(r)).not.toContain('SECRETKEY'); expect(r[0].playback).toBe('embed'); expect(r[0].artist).toBe('Artist')
  })
  it('reports quota exhaustion and stops calling Google', async () => {
    const f = vi.fn(async () => json({ error: { errors: [{ reason: 'quotaExceeded' }] } }, 403)); vi.stubGlobal('fetch', f)
    const p = youtube(cfg({ YOUTUBE_API_KEY: 'k' }))
    await expect(p.metadata!.search('aa bb', { region: 'US', limit: 5 })).rejects.toMatchObject({ code: 'quota' })
    await expect(p.metadata!.search('cc dd', { region: 'US', limit: 5 })).rejects.toMatchObject({ code: 'quota' }); expect(f).toHaveBeenCalledTimes(1)
  })
  it('playback: embed info only when the video may be embedded, else unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: URL) => json({ items: [String(u).includes('id=ok') ? video('ok') : video('no', { status: { embeddable: false } })] })))
    const p = youtube(cfg({ YOUTUBE_API_KEY: 'k' }))
    expect(await p.playback!.resolve('ok', { region: 'US' })).toMatchObject({ kind: 'embed', videoId: 'ok' })
    await expect(p.playback!.resolve('no', { region: 'US' })).rejects.toMatchObject({ status: 404 })
  })
  it('returns several exact recovery candidates but rejects covers and remixes', async () => {
    const row = (id: string, title: string) => video(id, { snippet: { title, channelTitle: 'Artist - Topic', thumbnails: { high: { url: 'x' } } } })
    vi.stubGlobal('fetch', vi.fn(async (u: URL) => String(u).includes('/search')
      ? json({ items: ['original001', 'remixed0001', 'covered0001', 'second00001'].map((videoId) => ({ id: { videoId } })) })
      : json({ items: [row('original001', 'Exact Song'), row('remixed0001', 'Exact Song Remix'), row('covered0001', 'Exact Song Cover'), row('second00001', 'Exact Song')] })))
    const p = youtube(cfg({ YOUTUBE_API_KEY: 'k' }))
    const r = await p.alternatives({ title: 'Exact Song', artist: 'Artist', duration: 200, exclude: ['original001'] }, 'US', 6)
    expect(r.map((x) => x.ref)).toEqual(['second00001'])
  })
})

describe('http api', () => {
  it('validates input, hides secrets, applies CORS allow-list and uniform errors', async () => {
    const app = await buildApp(cfg({ YOUTUBE_API_KEY: 'SECRETKEY' }))
    expect((await app.inject('/v1/search?q=a')).statusCode).toBe(400)
    expect((await app.inject('/v1/playback/nocolon')).json().error.code).toBe('bad-id')
    expect((await app.inject('/v1/nothing')).json().error.code).toBe('not-found')
    const prov = await app.inject('/v1/providers'); expect(prov.body).not.toContain('SECRETKEY')
    const ok = await app.inject({ url: '/health', headers: { origin: 'http://localhost:5300' } }); expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5300')
    const bad = await app.inject({ url: '/health', headers: { origin: 'https://evil.example' } }); expect(bad.headers['access-control-allow-origin']).toBeUndefined()
    const prev = await app.inject({ url: '/health', headers: { origin: 'https://velora-web-git-play-team.vercel.app' } }); expect(prev.headers['access-control-allow-origin']).toBe('https://velora-web-git-play-team.vercel.app')
    const fake = await app.inject({ url: '/health', headers: { origin: 'https://notvelora.vercel.app' } }); expect(fake.headers['access-control-allow-origin']).toBeUndefined()
    await app.close()
  })
  it('rate-limits', async () => {
    const app = await buildApp(cfg({ RATE_LIMIT_PER_MIN: '3' })); const codes: number[] = []
    for (let i = 0; i < 5; i++) codes.push((await app.inject('/health')).statusCode)
    expect(codes).toEqual([200, 200, 200, 429, 429]); await app.close()
  })
  it('a search hit is not a playable track: playback verifies the audio host', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: any, i?: any) => String(u).includes('/stream') ? new Response('', { status: 400 }) : json({ data: [] })))
    const app = await buildApp(cfg()); const r = await app.inject('/v1/playback/audius:deadbeef'); expect(r.statusCode).toBe(404); expect(r.json().error.code).toBe('unavailable'); await app.close()
  })
  it('audius playback returns the official stream URL after proving it serves audio', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0xff, 0xfb]), { status: 206, headers: { 'content-type': 'audio/mpeg' } })))
    const app = await buildApp(cfg()); const r = (await app.inject('/v1/playback/audius:abc')).json().playback
    expect(r).toMatchObject({ kind: 'audio', fullLength: true, verified: true }); expect(r.url).toContain('/tracks/abc/stream'); await app.close()
  })
})

import { judgeRecording } from '../src/match.js'
describe('judgeRecording (same recording across catalogues)', () => {
  const o = { title: 'Hai Re (Telugu)', artist: 'Anirudh Ravichander, Thaman S, Kalyan Chakravarthy', duration: 206 }
  it('accepts the same recording worded differently', () => expect(judgeRecording(o, { id: '1', title: 'Hai Re (From "Itllu Arjuna")', artist: 'S.S. Thaman, Anirudh Ravichander & Kalyan Chakravarthy', duration: 205 }).ok).toBe(true))
  it('rejects covers, other languages and different lengths', () => {
    expect(judgeRecording(o, { id: '2', title: 'Hai Re cover', artist: 'Anirudh Ravichander', duration: 206 }).ok).toBe(false)
    expect(judgeRecording(o, { id: '3', title: 'Hai Re (Hindi)', artist: 'Anirudh Ravichander', duration: 206 }).ok).toBe(false)
    expect(judgeRecording(o, { id: '4', title: 'Hai Re', artist: 'Anirudh Ravichander', duration: 260 }).ok).toBe(false)
    expect(judgeRecording(o, { id: '5', title: 'Hai Re (Sped Up)', artist: 'Anirudh Ravichander', duration: 206 }).ok).toBe(false)
  })
})
