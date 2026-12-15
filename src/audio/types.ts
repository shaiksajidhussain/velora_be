/** What discovery (YouTube Music) says a song is. Audio sources are searched for exactly this recording. */
export type SongKey = { title: string; artist: string; album?: string; duration: number; language?: string }
/** One thing an audio source offers; it is only used if `judgeRecording` agrees it is the same recording. */
export type RawAudio = { id: string; title: string; artist: string; album?: string; duration: number; url?: string; art?: string; license?: string }
export type AudioSourceInfo = { id: string; label: string; kind: 'full' | 'preview'; terms: string; /** Signed links that stop working after this many seconds: minted per request, never cached. */ expiresInSec?: number }
export interface AudioSource {
  info: AudioSourceInfo
  configured(): boolean
  /** Candidate recordings for this song. Must not play anything; may return near misses (the resolver judges them). */
  find(key: SongKey, o: { region: string }): Promise<RawAudio[]>
  /** The URL to hand to the browser's audio element for a chosen candidate. */
  url(c: RawAudio): Promise<string | null> | string | null
  /** For short-lived links: whether the host sends CORS headers and honours ranges (learned once, not probed on every play). */
  transport?(url: string): Promise<{ cors: boolean; seekable: boolean }>
}
export type AudioChoice = { source: string; ref?: string; expiresAt?: number; label: string; kind: 'full' | 'preview'; url: string; title: string; artist: string; duration: number; seconds?: number; cors: boolean; seekable: boolean; quality: { format: string; kbps?: number }; probeMs: number; verified: true; why: string; attribution?: string }
export type AudioResolution = {
  key: SongKey; full: AudioChoice | null; preview: AudioChoice | null
  /** The same recording as an official YouTube video (judged like any other candidate), for YouTube's own visible player. Only when asked for. */
  embed?: { videoId: string; title: string; artist: string; duration: number; why: string } | null
  tried: { source: string; kind: string; candidates: number; matched: boolean; note?: string }[]
}
