# velora_be

Local backend for VELORA Web. `velora_web -> velora_be -> music providers`. Node 20+, TypeScript, Fastify.

```
npm install
cp .env.example .env     # optional keys; nothing is required to start
npm run dev              # http://127.0.0.1:8787
npm test                 # unit tests (mocked HTTP, no network)
npm run live             # real providers: verifies audio is actually served (needs the server running)
npx tsx scripts/coverage.ts   # mainstream coverage measurement
```

Metadata and playback are separate. A provider has a `metadata` part (search, trending, track, album, artist, related) and a `playback` part (`resolve(ref) -> PlaybackInfo`). The backend returns playback information only; it never extracts streams, never carries audio and never touches user credentials.

| Endpoint | Purpose |
|---|---|
| `GET /health`, `GET /v1/providers[?probe=1]` | liveness, which providers are configured / reachable, terms, YouTube quota |
| `GET /v1/search?q&region&limit&providers&collections=1` | tracks per provider (+ albums, artists) |
| `GET /v1/suggest?q` | search suggestions |
| `GET /v1/home?region`, `GET /v1/trending` | shelves |
| `GET /v1/tracks/:id`, `/albums/:id`, `/artists/:id`, `/playlists/:id` | ids look like `ytmusic:<videoId>`, `audius:abc`, `itunes:123` |
| `GET /v1/trending?region&language=telugu` | chart playlists per country / Indian language (YouTube Music) |
| `GET /v1/tracks/:id/related`, `/v1/recommendations?seed=` | recommendations |
| `GET /v1/lyrics?title&artist&duration` | synced lyrics (LRCLIB) |
| `GET /v1/playback/:id` | `audio` (verified full-length URL), `preview` (30 s), or `embed` (YouTube visible player) |
| `GET /v1/alternative?title&artist&duration&exclude` | another embeddable YouTube upload of the same song |

Keys (`YOUTUBE_API_KEY`, `JAMENDO_CLIENT_ID`) live only in `.env` / host secrets, are never logged and never returned (a test asserts this).
