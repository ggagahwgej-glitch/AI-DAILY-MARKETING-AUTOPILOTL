import { log } from '../store';

// Polite HTTP client for scanning the user's own website.
export const BOT_UA = 'AIMarketingAutopilot/1.0 (marketing-content-bot; respects robots.txt)';

export class FetchError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = 'FetchError';
  }
}

export async function politeFetch(
  url: string,
  opts: { timeoutMs?: number; accept?: string; maxBytes?: number } = {},
): Promise<{ status: number; body: string; finalUrl: string; contentType: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': BOT_UA,
        Accept: opts.accept ?? 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en',
      },
      redirect: 'follow',
    });
    const contentType = res.headers.get('content-type') ?? '';
    const maxBytes = opts.maxBytes ?? 3 * 1024 * 1024;
    const buf = Buffer.from(await res.arrayBuffer());
    const body = buf.subarray(0, maxBytes).toString('utf-8');
    return { status: res.status, body, finalUrl: res.url, contentType };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new FetchError(`Network error fetching ${url}: ${msg}`);
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchBinary(url: string, timeoutMs = 20000): Promise<{ buf: Buffer; contentType: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': BOT_UA, Accept: 'image/*,*/*;q=0.8' },
      redirect: 'follow',
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 15 * 1024 * 1024) return null;
    return { buf, contentType: res.headers.get('content-type') ?? 'application/octet-stream' };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function absolutize(base: string, maybeRelative: string): string | null {
  try {
    return new URL(maybeRelative, base).toString();
  } catch {
    return null;
  }
}

export function sameSite(a: string, b: string): boolean {
  try {
    const ha = new URL(a).hostname.replace(/^www\./, '');
    const hb = new URL(b).hostname.replace(/^www\./, '');
    return ha === hb;
  } catch {
    return false;
  }
}

export function normalizeUrl(raw: string): string {
  let u = raw.trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  const parsed = new URL(u);
  parsed.hash = '';
  return parsed.toString();
}

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export async function safeLog(scope: string, message: string, level: 'info' | 'warn' | 'error' | 'success' = 'info') {
  try {
    await log(scope, message, level);
  } catch {
    /* logging must never break scanning */
  }
}
