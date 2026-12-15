// Deciding whether another upload is the SAME song. A wrong match is worse than no match, so this is strict:
// the title must agree, the duration must agree, and a candidate may not be a remix/cover/live/etc. unless the original is.
export type SongKey = { title: string; artist: string; duration: number }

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
