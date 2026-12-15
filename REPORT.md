# velora_be: what was built, what works, what does not

## Built
Fastify + TypeScript service (`src/`), providers: **Audius** (full tracks), **Apple iTunes Search** (metadata + 30 s previews), **Jamendo** (full CC tracks, needs free client id), **YouTube official Data API** (metadata + embeddability; playback only via YouTube's visible player, needs key), **LRCLIB** (lyrics). In-memory cache (TTL, in-flight de-dup, stale-if-error), per-IP rate limits (240/min, 60/min search), CORS allow-list, uniform JSON errors, secrets only from environment, 11 unit tests.
Frontend (`velora-website/src/play`): `be.ts` client; search, Home, playback info, lyrics and YouTube alternative lookups go through the backend; everything falls back to the previous direct paths if the backend is down. New "Previews" search group; themes, layouts, players, library untouched.

## Results (real providers, 2026-12-15)
| Check | Result |
|---|---|
| Unit tests (backend 11, website play 12) | all pass |
| Audius tracks verified playable (30 queries, Telugu/Tamil/Hindi/Malayalam/Punjabi/Korean/English/lofi...) | 76/79 (96%); 3 failures were hour-long mixes whose host timed out |
| Audius file sizes vs listed length | consistent with ~320 kbps full tracks (e.g. 241 s -> 9.6 MB, last bytes fetched OK) |
| Apple previews verified (after storefront fix) | 90/90 |
| Real Chrome, VELORA player: Audius song plays, duration 240.7 s = listed 241 s, seeks to the last seconds, ends, queue advances | pass |
| Apple preview plays as 30 s clip | pass |
| Synced lyrics via backend (Tum Hi Ho, 45 lines) | pass |
| Refused/missing audio ends in a clear error state | pass |
| **Mainstream songs playable in FULL: 30 popular Indian + international songs, top Apple hit as reference, same-song match on Audius** | **0/30** |
| YouTube provider live | **not tested live: no API key available; tested against a mocked Google API only** |
| Jamendo live | not tested: no client id |

## What does not work
- Full-length mainstream music. Audius contains independent uploads, covers, instrumentals, mixes; Apple gives 30 s previews only.
- YouTube search/playback until a key exists; when it does it is visible-video only, no background play (provider rule).
- Audio is never decoded by the backend, so EQ/visualiser on cross-origin audio is unverified in this round (an earlier check showed Audius is CORS-open to Web Audio).

## Hosting (limits from provider docs, read 2026-12-15)
| | Render free web service | Cloudflare Workers free | Vercel Hobby |
|---|---|---|---|
| Fit | Runs this Fastify app as is | Needs a port of the route layer to a fetch handler (e.g. Hono); providers already use only `fetch` | Site already uses all 12 functions; one catch-all function would need an existing one removed |
| Limits | Sleeps after 15 min idle, ~1 min cold start; 750 h/month per workspace; "not for production"; memory cache lost on sleep | 100,000 req/day, 10 ms CPU, 50 external subrequests per request, 128 MB | 12 functions |
| Cost | 0 | 0 | 0 |
| Verdict | Easiest to try; cold starts hurt first search | Best fit for the long run (no sleep, global); small rewrite | Not viable without dropping a function |
Free-tier caveat for all: the YouTube quota (10,000 units/day, 100 searches) is the real ceiling, not hosting.

## Remaining for the native VELORA experience in a browser
1. A licensed full-length source for mainstream Indian/international catalogue (label deals, or user-subscription SDKs). No free authorised one exists.
2. YouTube API key (free) if YouTube "watch" mode is wanted; Jamendo client id (free) for more CC music.
3. Choose host and deploy (needs your approval); set `ALLOWED_ORIGINS` and `VITE_VELORA_BE` for the production build.
4. Port to a Workers-compatible handler if Cloudflare is chosen.
5. Real-iPhone test of background playback with backend-resolved URLs (earlier iPhone test showed plain `<audio>` keeps playing when locked).
