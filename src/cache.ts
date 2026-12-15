/** Small in-memory cache: TTL, size cap, in-flight de-duplication and stale-if-error. */
export class Cache {
  private m = new Map<string, { at: number; v: unknown }>()
  private flight = new Map<string, Promise<unknown>>()
  hits = 0; misses = 0; stale = 0
  constructor(private max = 1000) {}
  get size() { return this.m.size }
  /** Returns a fresh entry, else runs `load` once however many callers ask; if `load` fails a stale entry (up to `staleMs` old) is served instead. */
  async wrap<T>(key: string, ttlMs: number, load: () => Promise<T>, staleMs = 24 * 3600e3): Promise<T> {
    const h = this.m.get(key)
    if (h && Date.now() - h.at < ttlMs) { this.hits++; return h.v as T }
    const f = this.flight.get(key); if (f) return f as Promise<T>
    this.misses++
    const p = (async () => {
      try { const v = await load(); this.set(key, v); return v }
      catch (e) { if (h && Date.now() - h.at < staleMs) { this.stale++; return h.v as T } throw e }
    })().finally(() => this.flight.delete(key))
    this.flight.set(key, p); return p
  }
  set(k: string, v: unknown) { this.m.delete(k); this.m.set(k, { at: Date.now(), v }); while (this.m.size > this.max) this.m.delete(this.m.keys().next().value as string) }
}
