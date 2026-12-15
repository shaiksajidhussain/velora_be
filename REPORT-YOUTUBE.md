# Enabling YouTube in velora_be

## What is missing
Exactly one setting: `YOUTUBE_API_KEY`. The YouTube provider is fully written (search, trending, track lookup, embeddability and region checks, quota ledger, same-song alternative lookup). Without a key it reports `configured: false`, which the frontend shows as "YouTube search isn't switched on in this build". No OAuth client, billing account or login is needed for search.

## Get the key (about 5 minutes, free, done in your own Google account)
1. Open https://console.cloud.google.com and sign in. Create a project (name e.g. `velora-web`).
2. Menu > APIs & Services > Library > search "YouTube Data API v3" > Enable.
3. APIs & Services > Credentials > Create credentials > API key. Copy it.
4. Edit the key: API restrictions > Restrict key > YouTube Data API v3. Application restrictions: None (this key is used from a server; do not use "Websites"/HTTP referrers, they make Google reject server calls).
5. Put it in `velora_be/.env` (already created, git-ignored): `YOUTUBE_API_KEY=your-key`. Never paste it in chat, in the frontend or in a commit.
6. Restart: stop `npm start`, run it again. Then `npm run check:youtube -- "Itlu Arjuna Hai Re"` explains any failure in plain words, and on success prints the real search results with embeddable / region / oEmbed flags.
Default quota: 10,000 units a day; a search costs 100 (plus 1 for details), i.e. about 95 searches a day; results are cached 6 h by the backend.

## Search to playback (what is metadata, what is playback)
1. `GET /v1/search?q=Itlu Arjuna Hai Re` — **metadata**: backend calls YouTube `search.list` (embeddable music videos), then `videos.list` for durations, embeddable flag and region blocks. A result means "this video exists and may be embedded", not "it plays".
2. Tapping a track — `GET /v1/playback/youtube:<id>` — 1 unit: re-checks embeddable/region and answers `{kind:'embed', videoId}`. Still not audio.
3. The frontend loads YouTube's own IFrame player (visible video). That is the only authorised playback; real success is only known when the player reports "playing" (the app handles error codes 100/101/150 and tries `/v1/alternative`).
4. Full-length audio without video: not available from YouTube through any authorised method.

## "Itlu Arjuna" / "Hai Re" today (no key; live results)
- Apple lists the film as **"Itllu Arjuna"** (double l). Searching "Itlu Arjuna Hai Re" still finds it: "Hai Re" single and soundtrack versions (S.S. Thaman, Anirudh Ravichander, Kalyan Chakravarthy, 205 s), plus Chinni Chinni, Yellow Chunni, Kotha Poradu, Soul Of Arjun (Hai Re Reprise).
- Playback of those: **30-second preview only** (verified, plays in the VELORA player; real audio length 30 s).
- Audius: nothing for the original; only unrelated covers ("Dekha Na Hai Re Socha Na" by Arv is a different song).
- Lyrics: LRCLIB has synced Telugu lyrics (found via backend).
- Full-length authorised direct audio: **none found**. YouTube embed (needs key) is the only full-length route.
