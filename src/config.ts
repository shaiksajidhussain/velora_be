// All settings come from the environment. Keys are read once here and never logged or returned.
export type Config = {
  port: number; host: string; origins: string[]; youtubeKey?: string; innertube: boolean; youtubeBase: string; jamendoId?: string
  audiomackKey?: string; audiomackSecret?: string; audiomackBase: string
  audiusBase: string; itunesBase: string; lrclibBase: string; appName: string; rateLimit: number; searchRateLimit: number; logLevel: string
}
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d }
  return {
    port: num(env.PORT, 8787), host: env.HOST || '127.0.0.1',
    origins: (env.ALLOWED_ORIGINS ?? 'http://localhost:5300,http://localhost:5301,http://127.0.0.1:5300,http://127.0.0.1:5301,https://veloramusic.vercel.app').split(',').map((s) => s.trim()).filter(Boolean),
    youtubeKey: env.YOUTUBE_API_KEY?.trim() || undefined, innertube: !['0', 'false', 'off'].includes((env.INNERTUBE_EXPERIMENTAL ?? '1').toLowerCase()), youtubeBase: env.YOUTUBE_API_BASE || 'https://www.googleapis.com/youtube/v3',
    jamendoId: env.JAMENDO_CLIENT_ID?.trim() || undefined,
    audiomackKey: env.AUDIOMACK_CONSUMER_KEY?.trim() || undefined, audiomackSecret: env.AUDIOMACK_CONSUMER_SECRET?.trim() || undefined, audiomackBase: env.AUDIOMACK_API_BASE || 'https://api.audiomack.com/v1',
    audiusBase: env.AUDIUS_API_BASE || 'https://api.audius.co/v1', itunesBase: env.ITUNES_API_BASE || 'https://itunes.apple.com',
    lrclibBase: env.LRCLIB_API_BASE || 'https://lrclib.net/api', appName: env.APP_NAME || 'velora_web',
    rateLimit: num(env.RATE_LIMIT_PER_MIN, 240), searchRateLimit: num(env.SEARCH_RATE_LIMIT_PER_MIN, 60), logLevel: env.LOG_LEVEL || 'info',
  }
}
