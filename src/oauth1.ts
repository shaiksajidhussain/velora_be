import { createHmac, randomBytes } from 'node:crypto'

// OAuth 1.0a request signing (RFC 5849, HMAC-SHA1), the scheme Audiomack's API uses. Two-legged: consumer key and secret only,
// no user token (public music endpoints). The credentials stay in the backend; nothing here is ever logged or sent to a browser.
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())

export type OAuthInput = {
  method: string; url: string
  /** Query and form-body parameters of the request (they are part of the signature). */
  params?: Record<string, string>
  consumerKey: string; consumerSecret: string; token?: string; tokenSecret?: string
  nonce?: string; timestamp?: number
}
export function oauthSign(i: OAuthInput): { header: string; signature: string; base: string } {
  const u = new URL(i.url)
  const oauth: Record<string, string> = {
    oauth_consumer_key: i.consumerKey, oauth_nonce: i.nonce ?? randomBytes(16).toString('hex'), oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(i.timestamp ?? Math.floor(Date.now() / 1000)), oauth_version: '1.0', ...(i.token ? { oauth_token: i.token } : {}),
  }
  const all: [string, string][] = [...u.searchParams.entries(), ...Object.entries(i.params ?? {}), ...Object.entries(oauth)]
  const norm = all.map(([k, v]) => [enc(k), enc(v)] as const).sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('&')
  const base = `${i.method.toUpperCase()}&${enc(u.origin + u.pathname)}&${enc(norm)}`
  const signature = createHmac('sha1', `${enc(i.consumerSecret)}&${enc(i.tokenSecret ?? '')}`).update(base).digest('base64')
  const header = 'OAuth ' + Object.entries({ ...oauth, oauth_signature: signature }).map(([k, v]) => `${enc(k)}="${enc(v)}"`).join(', ')
  return { header, signature, base }
}
