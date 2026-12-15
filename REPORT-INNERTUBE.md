# Experimental YouTube Music provider (YouTube.js, no API key)

## Evaluation: YouTube.js vs ytmusicapi
Both speak YouTube Music's private InnerTube API anonymously. **YouTube.js (v18.3, MIT, Node/TypeScript)** fits this backend directly, runs in-process and covers search, suggestions, albums, artists, playlists, home, explore and up-next. ytmusicapi (Python) has the same reach (plus a ready-made charts helper) but would need a separate Python service; no extra capability that mattered. Chosen: YouTube.js. Country/language **charts** were added by calling the same browse endpoint YouTube Music's own Charts page uses.

## Safety boundaries (enforced by a test)
Anonymous session, no cookies/login, `retrieve_player: false` (the player script is never downloaded, so signature/`n` deciphering cannot happen), only search/browse/next endpoints, never any streaming-data call. Playback is YouTube's own visible embedded player after a keyless oEmbed check. Switch off with `INNERTUBE_EXPERIMENTAL=0`. Unofficial: YouTube can change or block it any time and its terms may not allow it in a public product. Local testing only.

## What was built
`src/providers/ytmusic.ts`: search (songs, falls back to videos), suggestions, track, related (up-next radio), album, artist (top songs + albums), playlist, search for albums/artists/playlists, trending (country video charts, Indian-language chart playlists, Explore fallback), home shelves, artwork (upsized to 544 px), durations, explicit flag, album/artists metadata. Endpoints added: `/v1/playlists/:id`, `/v1/trending?language=`. Frontend: YouTube Music results appear in the existing YouTube group and play in the existing player/recovery flow; Audius and Apple stay optional. Backend can be tested for the phone via the LAN address (frontend picks `http://<same host>:8787` in dev).

## Results (local, India network, 2026-12-15)
**Search accuracy** (5 uncached runs per query, expected song in rank 1 and in top 3): Itlu Arjuna, Hai Re, Hai Re Itlu Arjuna, Chinni Chinni, Yellow Chunni, plus film-qualified variants: **7/7 top-1, 7/7 top-3**. The correct recordings (Itllu Arjuna (Telugu) album, 206 s / 251 s / 212 s) come back with artwork, album and duration.
**Latency** (uncached, backend to YouTube Music and back): 373-748 ms, median about 500 ms. Trending: 300-1000 ms. Cached: a few ms.
**Reliability:** 35/35 uncached searches succeeded, 0 failures; one retry with a fresh session built in.
**Other endpoints (Hai Re):** suggestions, album (7 tracks), artist (Thaman S: top songs + 10 albums + art), playlist (22 tracks), track, related (8 Telugu songs), home (7 shelves), synced lyrics (58 lines) all returned data.
**Trending:** Telugu / Tamil / Hindi use YouTube's weekly chart playlists ("Top Weekly Videos Telugu" etc.): 15 songs each with art, duration and artists; Telugu, Tamil, Hindi lists are plausible for their language. "International" uses the chart of that name; US/KR country charts are *video* charts (include live performances and TV clips, not clean studio tracks).
**Playback in real Chrome through the VELORA app, YouTube player:** 16/16 played (4 searched songs including Hai Re, Chinni Chinni, Yellow Chunni, and 12 trending songs across Telugu, Tamil, Hindi and international): status "playing" and position advanced. An earlier run with search-derived Tamil lists hit one error-150 video (owner blocks embedding) and the app showed a clear message, no wrong substitute.

## Limitations
- Playback is YouTube's visible embed only: video on screen, no audio-only, no background play, so not the native Now Playing experience.
- The oEmbed check does not detect "embedding disabled on request" (error 150): such videos pass the backend check and fail in the player (the app handles it with a clear message / alternative).
- Unofficial API: can break or be blocked; terms risk; not for a public deployment.
- The India Explore "Trending" shelf follows the server's IP, not the requested region; country charts are used instead. Some Explore rows have no duration.
- Language trending exists only for the languages YouTube publishes charts for (India: Telugu, Tamil, Punjabi, Bhojpuri, Haryanvi, Hindi, International); others fall back to search.
- Not tested on a real iPhone; not deployed.
