// How much mainstream catalogue is actually playable in full? For each song, take Apple's top hit as the reference recording
// and ask whether any Audius or Jamendo-style full-length result is the SAME song (same title, artist and length, not a cover).
import { judge } from '../src/match.ts'
const B = 'http://127.0.0.1:8787'
const songs = ['Tum Hi Ho Arijit Singh', 'Kesariya Arijit Singh', 'Butta Bomma Armaan Malik', 'Srivalli Sid Sriram', 'Vaathi Coming Anirudh', 'Kanmani Anbodu Guna', 'Jimikki Kammal', 'Excuse Me Diljit Dosanjh', 'So High Sidhu Moose Wala', 'Dynamite BTS', 'How You Like That BLACKPINK', 'Shape of You Ed Sheeran', 'Love Story Taylor Swift', 'Blinding Lights The Weeknd', 'Levitating Dua Lipa', 'Chaiyya Chaiyya', 'Jai Ho A R Rahman', 'Naatu Naatu', 'Apna Bana Le Arijit', 'Pasoori Ali Sethi', 'Calm Down Rema', 'Flowers Miley Cyrus', 'Believer Imagine Dragons', 'Perfect Ed Sheeran', 'Co2 Prakash', 'Ranjha Jasleen Royal', 'Manike Mage Hithe', 'Ennai Konjam Maatri', 'Ghungroo War', 'Ekadantaya']
const j = async (p: string) => (await fetch(B + p)).json() as Promise<any>
let withRef = 0, covered = 0; const rows: any[] = []
for (const q of songs) {
  const ref = (await j(`/v1/search?q=${encodeURIComponent(q)}&providers=itunes&limit=3&region=IN`)).tracks?.[0]; if (!ref) continue; withRef++
  const au = (await j(`/v1/search?q=${encodeURIComponent(q)}&providers=audius&limit=15&region=IN`)).tracks ?? []
  const hit = au.find((c: any) => judge({ title: ref.title, artist: ref.artist, duration: ref.duration }, { id: c.ref, title: c.title, artist: c.artist, duration: c.duration }).ok)
  if (hit) covered++; rows.push({ q, reference: `${ref.title} — ${ref.artist}`, fullLengthSameSong: hit ? `${hit.title} — ${hit.artist}` : null })
}
console.log(JSON.stringify({ songs: withRef, fullLengthAvailable: covered, pct: Math.round(covered / withRef * 100), rows }, null, 1))
