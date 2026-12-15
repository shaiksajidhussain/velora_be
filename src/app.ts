import type { IncomingMessage, ServerResponse } from 'node:http'
import Fastify, { type FastifyInstance } from 'fastify'
import cors from '@fastify/cors'
import rateLimit from '@fastify/rate-limit'
import { loadConfig, type Config } from './config.js'
import { createCatalog, type Catalog } from './catalog.js'
import { HttpError } from './errors.js'

/** Vercel preview deployments of the VELORA site (velora-*.vercel.app) may call the API too, so a branch can be tested before it is merged. */
const PREVIEW = /^https:\/\/velora[a-z0-9-]*\.vercel\.app$/
const region = (v: unknown) => (typeof v === 'string' && /^[A-Za-z]{2}$/.test(v) ? v.toUpperCase() : 'US')
const int = (v: unknown, d: number, lo: number, hi: number) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d }
const text = (v: unknown, name: string, min = 1, max = 120) => { const s = typeof v === 'string' ? v.trim() : ''; if (s.length < min) throw new HttpError(400, 'bad-request', `${name} is required`); return s.slice(0, max) }
const list = (v: unknown) => (typeof v === 'string' && v ? v.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 8) : undefined)
type Rep = { header: (k: string, v: string) => unknown }
const cc = (r: Rep, seconds: number) => r.header('cache-control', `public, max-age=${seconds}`)

export async function buildApp(cfg: Config = loadConfig(), catalog: Catalog = createCatalog(cfg)): Promise<FastifyInstance> {
  const app = Fastify({
    // Behind Vercel's proxy the client address is in x-forwarded-for; without this every visitor would share one rate-limit bucket.
    trustProxy: !!process.env.VERCEL,
    // Query strings can carry search text; log the path only.
    logger: { level: cfg.logLevel, redact: ['req.headers.authorization', 'req.headers.cookie'], serializers: { req: (r: any) => ({ method: r.method, url: String(r.url).split('?')[0] }) } },
  }) as unknown as FastifyInstance
  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || cfg.origins.includes(origin) || PREVIEW.test(origin)), methods: ['GET', 'OPTIONS'], maxAge: 86400,
    exposedHeaders: ['x-ratelimit-remaining', 'retry-after'],
  })
  await app.register(rateLimit, { max: cfg.rateLimit, timeWindow: '1 minute', allowList: [], errorResponseBuilder: (_r, c) => ({ statusCode: 429, error: { code: 'rate-limited', message: `Too many requests, retry in ${Math.ceil(c.ttl / 1000)}s` } }) })
  app.addHook('onSend', async (_req, reply) => { reply.header('x-content-type-options', 'nosniff').header('referrer-policy', 'no-referrer') })
  app.setErrorHandler((e: any, req, reply) => {
    if (e instanceof HttpError) return reply.code(e.status).send({ error: { code: e.code, message: e.message } })
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: { code: e.code ?? 'bad-request', message: e.message } })
    req.log.error({ err: e.message }, 'unhandled'); return reply.code(500).send({ error: { code: 'internal', message: 'Something went wrong' } })
  })
  app.setNotFoundHandler((_r, reply) => reply.code(404).send({ error: { code: 'not-found', message: 'No such endpoint' } }))
  const search = { config: { rateLimit: { max: cfg.searchRateLimit, timeWindow: '1 minute' } } }

  app.get('/health', async () => ({ ok: true, time: new Date().toISOString(), cache: { size: catalog.cache.size, hits: catalog.cache.hits, misses: catalog.cache.misses, stale: catalog.cache.stale } }))
  app.get('/v1/providers', async (req, reply) => { cc(reply, 30); return { providers: await catalog.providerStatus((req.query as any).probe === '1') } })

  app.get('/v1/search', search, async (req, reply) => {
    const q = req.query as Record<string, unknown>
    const r = await catalog.search(text(q.q, 'q', 2, 100), { region: region(q.region), limit: int(q.limit, 15, 1, 25), providers: list(q.providers), collections: q.collections === '1' })
    cc(reply, 120); return r
  })
  app.get('/v1/suggest', search, async (req, reply) => { const q = req.query as Record<string, unknown>; cc(reply, 300); return { suggestions: await catalog.suggest(text(q.q, 'q', 2, 60), region(q.region)) } })
  app.get('/v1/trending', async (req, reply) => { const q = req.query as Record<string, unknown>; cc(reply, 300); return catalog.trending(region(q.region), int(q.limit, 20, 1, 40), list(q.providers), typeof q.language === 'string' ? q.language.toLowerCase().slice(0, 20) : undefined) })
  app.get('/v1/home', async (req, reply) => { cc(reply, 300); return catalog.home(region((req.query as any).region)) })

  const one = (kind: 'track' | 'album' | 'artist' | 'playlist', plural: string) => app.get(`/v1/${plural}/:id`, async (req, reply) => {
    cc(reply, 600); return { [kind]: await catalog.entity(kind, text((req.params as any).id, 'id', 3, 80), region((req.query as any).region)) }
  })
  one('track', 'tracks'); one('album', 'albums'); one('artist', 'artists'); one('playlist', 'playlists')
  const related = async (id: string, q: Record<string, unknown>, reply: Rep) => { cc(reply, 600); return { seed: id, tracks: await catalog.related(id, region(q.region), int(q.limit, 15, 1, 30)) } }
  app.get('/v1/tracks/:id/related', async (req, reply) => related(text((req.params as any).id, 'id', 3, 80), req.query as any, reply))
  app.get('/v1/recommendations', async (req, reply) => related(text((req.query as any).seed, 'seed', 3, 80), req.query as any, reply))

  app.get('/v1/lyrics', search, async (req, reply) => {
    const q = req.query as Record<string, unknown>
    const l = await catalog.lyrics({ title: text(q.title, 'title', 1, 120), artist: text(q.artist, 'artist', 1, 120), duration: Number(q.duration) || undefined })
    if (!l) throw new HttpError(404, 'no-lyrics', 'no lyrics found for this song'); cc(reply, 3600); return { lyrics: l }
  })
  app.get('/v1/playback/:id', async (req, reply) => {
    const id = text((req.params as any).id, 'id', 3, 80); const r = region((req.query as any).region)
    // Never cached by the browser for long: audio hosts can fall over between calls.
    reply.header('cache-control', 'no-store'); return { id, playback: await catalog.playback(id, r) }
  })
  /**
   * Authorised audio for a recording discovery named: a full-length match if one exists, else a labelled 30 s preview, else nothing.
   * Never a cover, remix or other song (see judgeRecording). Independent of which provider found the song.
   */
  app.get('/v1/audio/resolve', search, async (req, reply) => {
    const q = req.query as Record<string, unknown>
    const r = await catalog.audio.resolve({ title: text(q.title, 'title', 1, 150), artist: text(q.artist, 'artist', 1, 200), album: typeof q.album === 'string' ? q.album.slice(0, 150) : undefined, duration: Number(q.duration) || 0, language: typeof q.language === 'string' ? q.language.slice(0, 30) : undefined }, region(q.region), q.embed === '1')
    if (r.full?.expiresAt) reply.header('cache-control', 'no-store'); else cc(reply, 300)   // a signed link that expires in seconds must never be cached
    return r
  })
  /** Other embeddable YouTube uploads of the exact recording, ranked once so the client can recover without repeated searches. */
  app.get('/v1/alternatives', search, async (req, reply) => {
    const q = req.query as Record<string, unknown>
    const tracks = await catalog.alternatives({ title: text(q.title, 'title'), artist: text(q.artist, 'artist'), duration: Number(q.duration) || 0, exclude: list(q.exclude) ?? [] }, region(q.region), int(q.limit, 5, 1, 8))
    if (!tracks.length) throw new HttpError(404, 'no-match', 'no other embeddable version of this exact recording was found'); cc(reply, 600); return { tracks }
  })
  return app
}

let shared: Promise<FastifyInstance> | undefined
/**
 * Vercel entry point (it looks for src/app.ts and needs a default export that is a function or a server).
 * The app is built once per warm instance and every request is handed to Fastify's own server. Local runs use src/index.ts instead.
 */
export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const app = await (shared ??= buildApp().then(async (a) => { await a.ready(); return a }).catch((e) => { shared = undefined; throw e }))
  app.server.emit('request', req, res)
}
