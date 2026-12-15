import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'

const song = (id: string, title: string, over: any = {}) => ({ type: 'MusicResponsiveListItem', item_type: 'song', id, title, artists: [{ name: 'Thaman S' }, { name: 'Anirudh' }], album: { name: 'Itllu Arjuna' }, duration: { seconds: 206 }, thumbnails: [{ url: 'https://yt3.googleusercontent.com/x=w120-h120-l90-rj', width: 120 }], ...over })
const mock = {
  search: vi.fn(async (_q: string, o: any) => ({ contents: [{ contents: o?.type === 'video' ? [] : [song('5y85R9e5jkY', 'Hai Re (Telugu)'), song('bad', 'short id is ignored')] }] })),
  getSearchSuggestions: vi.fn(async () => [{ contents: [{ suggestion: { text: 'hai re' } }, { suggestion: { text: 'hai re song' } }] }]),
  getUpNext: vi.fn(async () => ({ contents: [{ type: 'PlaylistPanelVideo', video_id: '5y85R9e5jkY', title: { text: 'Hai Re (Telugu)' }, artists: [{ name: 'Anirudh' }], duration: { seconds: 206 }, thumbnail: [{ url: 'https://yt3.googleusercontent.com/y=w544-h544-l90-rj', width: 544 }] }, { type: 'PlaylistPanelVideo', video_id: 'sHr3Hz85x-M', title: { text: 'Soul Of Arjun' }, artists: [{ name: 'Thaman S' }], duration: { seconds: 261 }, thumbnail: [] }] })),
  getExplore: vi.fn(async () => ({ sections: [{ header: { title: { text: 'Trending' } }, contents: [{ type: 'MusicResponsiveListItem', item_type: 'video', id: 'abcdefghijk', title: 'Hit', author: { name: 'Label' }, duration: { seconds: 200 } }] }] })),
  getHomeFeed: vi.fn(async () => ({ sections: [] })),
  getPlaylist: vi.fn(async () => ({ items: Array.from({ length: 9 }, (_, i) => ({ type: 'MusicResponsiveListItem', item_type: 'video', id: 'chartvid' + String(i).padStart(3, '0'), title: 'Chart ' + i, flex_columns: [{ title: { text: 'Chart ' + i } }, { title: { text: 'Chart Artist • 3M views' } }], fixed_columns: [{ title: { text: '3:05' } }] })) })),
}
const charts = { data: { contents: { singleColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: [
  { musicCarouselShelfRenderer: { header: { musicCarouselShelfBasicHeaderRenderer: { title: { runs: [{ text: 'Languages' }] } } }, contents: [{ musicTwoRowItemRenderer: { title: { runs: [{ text: 'Top Weekly Videos Telugu' }] }, navigationEndpoint: { browseEndpoint: { browseId: 'VLPLtelugu' } } } }] } }] } } } }] } } } }
vi.mock('youtubei.js', () => ({ Innertube: { create: vi.fn(async () => ({ music: mock, actions: { execute: vi.fn(async () => charts) } })) } }))
const { ytmusic } = await import('../src/providers/ytmusic.js')
const { loadConfig } = await import('../src/config.js')
const p = ytmusic(loadConfig({ LOG_LEVEL: 'silent' } as any))

describe('ytmusic provider (experimental, mocked InnerTube)', () => {
  it('needs no key and is on by default; can be switched off', () => { expect(p.configured()).toBe(true); expect(ytmusic(loadConfig({ INNERTUBE_EXPERIMENTAL: '0' } as any)).configured()).toBe(false) })
  it('maps songs with artwork, duration, artists, album and drops malformed ids', async () => {
    const r = await p.metadata!.search('hai re', { region: 'IN', limit: 5 })
    expect(r).toHaveLength(1); expect(r[0]).toMatchObject({ id: 'ytmusic:5y85R9e5jkY', title: 'Hai Re (Telugu)', artist: 'Thaman S, Anirudh', album: 'Itllu Arjuna', duration: 206, playback: 'embed' })
    expect(r[0].art).toContain('w544-h544')
  })
  it('suggestions, track and related come from the search/next endpoints', async () => {
    expect(await p.metadata!.suggest!('hai', { region: 'IN', limit: 5 })).toEqual(['hai re', 'hai re song'])
    expect((await p.metadata!.track!('5y85R9e5jkY', { region: 'IN' }))?.title).toBe('Hai Re (Telugu)')
    expect((await p.metadata!.related!('5y85R9e5jkY', { region: 'IN', limit: 5 })).map((t) => t.ref)).toEqual(['sHr3Hz85x-M'])
  })
  it('trending falls back to the Trending shelf when a country has no chart', async () => { expect((await p.metadata!.trending!({ region: 'IN', limit: 5 }))[0]).toMatchObject({ ref: 'abcdefghijk', artist: 'Label' }) })
  it('language trending uses the official chart playlist and reads artist and length from the row', async () => {
    const r = await p.metadata!.trending!({ region: 'IN', limit: 5, language: 'telugu' })
    expect(r).toHaveLength(5); expect(r[0]).toMatchObject({ artist: 'Chart Artist', duration: 185 }); expect(mock.getPlaylist).toHaveBeenCalledWith('PLtelugu')
  })
  it('retries once with a fresh session when YouTube fails, then reports a clear error', async () => {
    mock.search.mockRejectedValueOnce(new Error('boom')); expect((await p.metadata!.search('x y', { region: 'GB', limit: 3 })).length).toBe(1)
    mock.search.mockRejectedValue(new Error('down')); await expect(p.metadata!.search('x y', { region: 'GB', limit: 3 })).rejects.toMatchObject({ code: 'upstream' }); mock.search.mockReset()
  })
  it('playback is only an embed after a keyless oEmbed check', async () => {
    const f = vi.fn(async (u: any) => new Response('{}', { status: String(u).includes('blocked') ? 401 : String(u).includes('gone') ? 404 : 200 })); vi.stubGlobal('fetch', f)
    expect(await p.playback!.resolve('abcdefghijk', { region: 'IN' })).toMatchObject({ kind: 'embed', videoId: 'abcdefghijk' })
    await expect(p.playback!.resolve('blockedvid1', { region: 'IN' })).rejects.toMatchObject({ status: 404 })
    await expect(p.playback!.resolve('gone0000000', { region: 'IN' })).rejects.toMatchObject({ status: 404 }); vi.unstubAllGlobals()
  })
  it('never touches stream extraction', () => {
    const src = readFileSync(new URL('../src/providers/ytmusic.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    for (const bad of ['getInfo', 'getBasicInfo', 'getStreamingData', 'chooseFormat', 'decipher', 'download(', 'streaming_data', 'retrieve_player: true', 'cookie', 'googlevideo']) expect(src).not.toContain(bad)
    expect(src).toContain('retrieve_player: false')
  })
})
