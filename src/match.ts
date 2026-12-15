// Deciding whether another upload is the SAME song. A wrong match is worse than no match, so this is strict:
// the title must agree, the duration must agree, and a candidate may not be a remix/cover/live/etc. unless the original is.
export type SongKey = { title: string; artist: string; duration: number; language?: string }

const strip = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
const NOISE = /\b(official|video|audio|lyric(?:al)?s?|full|song|songs|hd|4k|1080p|music|visualizer|new|latest|promo|title track|from|movie|film|remix|cover|live|reprise|acoustic|karaoke|instrumental|version|dj)\b/g
const LANGS = ['tamil', 'telugu', 'hindi', 'malayalam', 'kannada', 'punjabi', 'bengali', 'marathi', 'korean', 'japanese', 'english', 'spanish']
export const languagesIn = (s: string) => new Set(LANGS.filter((l) => strip(s).includes(l)))
export const variants = (s: string): Set<string> => {
  const t = strip(s); const out = new Set<string>()
  const tests: [string, RegExp][] = [['remix', /\bremix|\bbootleg/], ['cover', /\bcover\b|tribute|originally perf\w*|in the style of|as made famous|sing[- ]?along|sing king|party tyme|backing track/], ['live', /\blive\b|\bconcert\b|\bperformance\b/], ['karaoke', /karaoke|instrumental|\bminus one\b|\(vocal\)|piano|guitar|violin|ukulele|flute|orchestra|saxophone|\bbeat\b|\bdrum/],
    ['reprise', /\breprise\b/], ['slowed', /slowed|reverb|sped up|nightcore|\b8d\b/], ['lofi', /lo-?fi/], ['acoustic', /acoustic|unplugged/], ['mashup', /mashup|\bmedley\b/], ['short', /#shorts|\bshorts?\b|\breels?\b/],
    ['trailer', /trailer|teaser|\bpromo\b|glimpse/], ['tutorial', /tutorial|lesson|how to play|reaction|review/], ['version', /\b(male|female|duet|unplugged|tamil|telugu|hindi|malayalam|kannada) version\b/]]
  for (const [k, re] of tests) if (re.test(t)) out.add(k)
  return out
}
/** The song's own name: brackets, "(From …)", featuring credits and upload noise removed. */
export const coreTitle = (title: string): string => strip(title).replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, ' ').replace(/\b(?:feat|ft|featuring)\b.*$/, ' ').replace(/\|.*$/, ' ').replace(/ - .*$/, ' ')
  .replace(NOISE, ' ').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim()
const toks = (s: string) => new Set(s.split(' ').filter((w) => w.length > 1))
const jaccard = (a: Set<string>, b: Set<string>) => { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n) }

export type Candidate = { id: string; title: string; artist: string; duration: number; art?: string }
export type Verdict = { ok: boolean; score: number; why: string }
export function judge(orig: SongKey, c: Candidate): Verdict {
  const vo = variants(orig.title + ' ' + orig.artist), vc = variants(c.title + ' ' + c.artist)
  for (const v of vc) if (!vo.has(v)) return { ok: false, score: 0, why: `candidate is a ${v}` }
  for (const v of vo) if (!vc.has(v)) return { ok: false, score: 0, why: `original is a ${v}, candidate is not` }
  const a = toks(coreTitle(orig.title)), b = toks(coreTitle(c.title))
  const flat = (x: string) => x.replace(/ /g, '')
  const tj = flat(coreTitle(orig.title)) === flat(coreTitle(c.title)) && a.size ? 1 : jaccard(a, b); if (tj < 0.7) return { ok: false, score: tj, why: 'title differs' }
  const tol = Math.max(6, orig.duration * 0.04)
  if (orig.duration > 0 && c.duration > 0 && Math.abs(orig.duration - c.duration) > tol) return { ok: false, score: tj, why: 'duration differs' }
  const lo = languagesIn(orig.title), lc = languagesIn(c.title)
  if (lo.size !== lc.size || [...lo].some((x) => !lc.has(x))) return { ok: false, score: tj, why: 'language/version differs' }
  // The credited artists must be the ones on the candidate: the first-listed one must be the uploader/credited artist, and at least 60% of all credited names must appear.
  const names = strip(orig.artist).split(/,|&| and | x | feat\.?|ft\.?/).map((n) => n.replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean)
  const hay = ' ' + strip(c.artist + ' ' + c.title).replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ') + ' '
  const artistField = ' ' + strip(c.artist).replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ') + ' '
  const hit = names.map((n) => hay.includes(' ' + n + ' '))
  if (names.length && (!artistField.includes(' ' + names[0] + ' ') || hit.filter(Boolean).length < Math.ceil(names.length * 0.6))) return { ok: false, score: tj, why: 'artist differs' }
  return { ok: true, score: tj + 0.5, why: 'match' }
}
/** Best acceptable candidate, or null. Never returns something that only "looks similar". */
export function pickAlternative(orig: SongKey, list: Candidate[], excludeId: string): (Candidate & { verdict: Verdict }) | null {
  let best: (Candidate & { verdict: Verdict }) | null = null
  for (const c of list) { if (c.id === excludeId) continue; const v = judge(orig, c); if (v.ok && (!best || v.score > best.verdict.score)) best = { ...c, verdict: v } }
  return best
}

/**
 * "Is this candidate the SAME recording?" for audio that comes from a different catalogue than the metadata (YouTube Music says what the
 * song is; another service supplies the sound). Stricter than `judge` where it matters and fairer where catalogues word things differently:
 *  - a cover/remix/live/etc. marker must agree both ways, the title must agree, the credited artists must be there;
 *  - the length must agree to within 3 s (or 1.5%) -- that is the real fingerprint, since two catalogues rarely time one recording identically;
 *  - language words ("(Telugu)", which YouTube Music adds to dubbed film versions) must not CONTRADICT; a candidate that does not mention
 *    a language is accepted only because the length agrees that tightly.
 */
export function judgeRecording(orig: SongKey, c: Candidate): Verdict {
  const vo = variants(orig.title + ' ' + orig.artist), vc = variants(c.title + ' ' + c.artist)
  for (const v of vc) if (!vo.has(v)) return { ok: false, score: 0, why: `candidate is a ${v}` }
  for (const v of vo) if (!vc.has(v)) return { ok: false, score: 0, why: `original is a ${v}, candidate is not` }
  const flat = (x: string) => x.replace(/ /g, '')
  const a = coreTitle(orig.title), b = coreTitle(c.title)
  const tj = a && flat(a) === flat(b) ? 1 : jaccard(toks(a), toks(b)); if (tj < 0.8) return { ok: false, score: tj, why: 'title differs' }
  if (orig.duration <= 0 || c.duration <= 0) return { ok: false, score: tj, why: 'length unknown, cannot confirm the recording' }
  const diff = Math.abs(orig.duration - c.duration); if (diff > Math.max(3, orig.duration * 0.015)) return { ok: false, score: tj, why: `length differs by ${Math.round(diff)} s` }
  const lo = languagesIn(orig.title), lc = languagesIn(c.title)
  if (orig.language) for (const l of languagesIn(orig.language)) lo.add(l)   // a catalogue that states the language (JioSaavn) counts like "(Telugu)" in the title
  if (lc.size && ([...lc].some((x) => !lo.has(x)) || [...lo].some((x) => !lc.has(x)))) return { ok: false, score: tj, why: 'language differs' }
  const names = strip(orig.artist).split(/,|&| and | x | feat\.?|ft\.?/).map((n) => n.replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean)
  const field = ' ' + strip(c.artist + ' ' + c.title).replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ') + ' '
  const hit = names.filter((n) => field.includes(' ' + n + ' ')).length
  if (names.length && hit < Math.max(1, Math.ceil(names.length * 0.5))) return { ok: false, score: tj, why: 'artist differs' }
  return { ok: true, score: tj + 1 - diff / Math.max(3, orig.duration * 0.015) * 0.3, why: 'same recording' }
}
