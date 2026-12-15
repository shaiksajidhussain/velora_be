export class HttpError extends Error { constructor(public status: number, public code: string, message?: string) { super(message ?? code) } }
export class PlaybackUnavailable extends HttpError { constructor(public reason: string) { super(404, 'unavailable', reason) } }
export class QuotaError extends HttpError { constructor(what = 'provider quota used up') { super(429, 'quota', what) } }
export class NotConfigured extends HttpError { constructor(what: string) { super(501, 'not-configured', what) } }
