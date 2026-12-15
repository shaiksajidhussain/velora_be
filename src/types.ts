export type PlaybackMode = 'full' | 'preview' | 'embed' | 'resolve'   // 'resolve': catalogue-only entry, audio is found by the audio resolver
export type Track = {
  id: string; provider: string; ref: string; title: string; artist: string; album?: string; art?: string
  duration: number; explicit?: boolean; year?: number; language?: string; label?: string; isrc?: string
  /** What playing this track can give: full-length audio, a short preview, or only the provider's own visible player. */
  playback: PlaybackMode
}
export type Album = { id: string; provider: string; title: string; artist: string; art?: string; year?: number; tracks: Track[] }
export type Artist = { id: string; provider: string; name: string; art?: string; tracks: Track[]; albums?: Album[] }
export type Playlist = { id: string; provider: string; title: string; art?: string; subtitle?: string; tracks: Track[] }
/** An album or playlist shown in a shelf; open it with /v1/albums/:id or /v1/playlists/:id. */
export type Collection = { id: string; kind: 'album' | 'playlist'; title: string; subtitle?: string; art?: string }
export type Shelf = { id: string; title: string; provider: string; items: Track[]; collections?: Collection[] }
export type Lyrics = { source: string; synced: { time: number; text: string }[]; plain?: string; instrumental?: boolean }

/** How a track can be played. `audio` and `preview` are plain audio URLs the browser fetches itself; the backend never carries audio. */
export type PlaybackInfo =
  | { kind: 'audio'; provider: string; url: string; fullLength: true; verified: boolean; mime?: string; cors?: boolean; seekable?: boolean; attribution?: string
      /** The URL stops working after this many seconds (signed links): ask again just before playing, and again after a stall or a seek that fails. */
      expiresInSec?: number }
  | { kind: 'preview'; provider: string; url: string; fullLength: false; seconds: number; verified: boolean; cors?: boolean }
  | { kind: 'embed'; provider: string; videoId: string; fullLength: true; note: string }

export type Ctx = { region: string; signal?: AbortSignal }
export type SearchOpts = Ctx & { limit: number; language?: string }

export type Capability = 'search' | 'suggest' | 'trending' | 'track' | 'album' | 'artist' | 'playlist' | 'related' | 'home'
/** Metadata: what a track is. Knows nothing about how to play it. */
export interface MetadataSource {
  search(q: string, o: SearchOpts): Promise<Track[]>
  suggest?(q: string, o: SearchOpts): Promise<string[]>
  trending?(o: SearchOpts): Promise<Track[]>
  track?(ref: string, o: Ctx): Promise<Track | null>
  album?(ref: string, o: Ctx): Promise<Album | null>
  artist?(ref: string, o: Ctx): Promise<Artist | null>
  playlist?(ref: string, o: Ctx): Promise<Playlist | null>
  related?(ref: string, o: SearchOpts): Promise<Track[]>
  home?(o: SearchOpts): Promise<Shelf[]>
  searchCollections?(q: string, o: SearchOpts): Promise<{ albums: Album[]; artists: Artist[]; playlists: Playlist[] }>
}
/** Playback: how to hear a track. Throws PlaybackUnavailable with a reason when it cannot. */
export interface PlaybackSource { resolve(ref: string, o: Ctx): Promise<PlaybackInfo> }

export type Provider = {
  id: string; label: string
  /** false when a key is needed and none is set */
  configured: () => boolean
  /** Experimental: only used when asked for by id (never part of the default provider set). */
  optIn?: boolean
  needs?: string
  /** Playback URLs are short-lived signed links: never cached, always minted just before use. */
  expiringUrls?: boolean
  terms: string
  metadata?: MetadataSource
  playback?: PlaybackSource
  capabilities: Capability[]
  probe?: () => Promise<void>
}
