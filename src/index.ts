import { loadConfig } from './config.js'
import { buildApp } from './app.js'
const cfg = loadConfig()
const app = await buildApp(cfg)
await app.listen({ port: cfg.port, host: cfg.host })
app.log.info({ youtube: !!cfg.youtubeKey, jamendo: !!cfg.jamendoId, origins: cfg.origins }, 'velora_be ready')
