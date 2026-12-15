import { describe, it, expect, vi, afterEach } from 'vitest'
import { jiosaavn } from '../src/providers/jiosaavn.js'
import { loadConfig } from '../src/config.js'

const row = { id: 'abc', title: 'Hai Re (From &quot;Itllu Arjuna&quot;)', subtitle: 'x - y', image: 'https://c.saavncdn.com/1/a-150x150.jpg', language: 'telugu', year: '2026', explicit_content: '0',
  more_info: { duration: '205', album: 'Itllu Arjuna', label: 'T-Series', artistMap: { primary_artists: [{ name: 'Thaman S' }, { name: 'Anirudh' }] }, encrypted_media_url: 'SECRET-DO-NOT-USE', media_preview_url: 'https://preview.example/x' } }
afterEach(() => vi.unstubAllGlobals())
describe('jiosaavn catalogue provider', () => {
  const p = jiosaavn(loadConfig({}))
  it('maps metadata and never exposes or requests audio addresses', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ results: [row] }), { status: 200 })))
    const [t] = await p.metadata!.search('hai re', { region: 'IN', limit: 5 })
    expect(t).toMatchObject({ id: 'jiosaavn:abc', title: 'Hai Re (From "Itllu Arjuna")', artist: 'Thaman S, Anirudh', duration: 205, language: 'telugu', playback: 'resolve' })
    expect(t.art).toContain('500x500')
    expect(JSON.stringify(t)).not.toMatch(/SECRET|preview\.example|encrypted|media_url/)
  })
  it('is centrally enabled and its playback refuses to return protected audio', async () => {
    expect(p.optIn).toBeUndefined()
    await expect(p.playback!.resolve('abc', { region: 'IN' })).rejects.toThrow(/catalogue data only/)
  })
  it('sends no credentials or cookies', async () => {
    const f = vi.fn(async () => new Response('{"results":[]}', { status: 200 })); vi.stubGlobal('fetch', f)
    await p.metadata!.search('x', { region: 'IN', limit: 1 })
    const init = (f.mock.calls[0] as any)[1]; expect(Object.keys(init.headers).map((h) => h.toLowerCase())).not.toContain('cookie'); expect(Object.keys(init.headers).map((h) => h.toLowerCase())).not.toContain('authorization')
  })
})
