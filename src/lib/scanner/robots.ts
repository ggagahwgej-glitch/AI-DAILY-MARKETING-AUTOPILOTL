import { politeFetch, FetchError } from './fetcher';

// ─────────────────────────────────────────────────────────────────────────────
// Minimal robots.txt parser (Google robots.txt specification subset).
// Caches per-origin results for the duration of a scan.
// ─────────────────────────────────────────────────────────────────────────────

interface Rule {
  allow: boolean;
  path: string;
}

export interface RobotsData {
  origin: string;
  fetched: boolean;
  rules: Rule[]; // applicable group's rules (already selected for our UA)
  sitemaps: string[];
  crawlDelaySec: number | null;
  reason: string;
}

function pathMatches(pattern: string, pathname: string): boolean {
  if (pattern === '') return true;
  let pat = pattern;
  let anchoredEnd = false;
  if (pat.endsWith('$')) {
    anchoredEnd = true;
    pat = pat.slice(0, -1);
  }
  const escaped = pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  const re = new RegExp(`^${escaped}${anchoredEnd ? '$' : ''}`);
  return re.test(pathname);
}

export function isPathAllowed(robots: RobotsData, pageUrl: string): boolean {
  if (!robots.fetched) return true;
  let pathname: string;
  try {
    const u = new URL(pageUrl);
    if (u.origin !== robots.origin) return false;
    pathname = u.pathname || '/';
  } catch {
    return false;
  }
  const matches = robots.rules
    .filter((r) => pathMatches(r.path, pathname))
    .sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow));
  if (matches.length === 0) return true;
  return matches[0].allow;
}

export async function fetchRobots(baseUrl: string): Promise<RobotsData> {
  const u = new URL(baseUrl);
  const origin = u.origin;
  const robotsUrl = `${origin}/robots.txt`;
  let body = '';
  try {
    const res = await politeFetch(robotsUrl, { accept: 'text/plain,*/*;q=0.5', timeoutMs: 10000 });
    if (res.status === 404) {
      return { origin, fetched: true, rules: [], sitemaps: [], crawlDelaySec: null, reason: 'No robots.txt — crawling allowed' };
    }
    if (res.status >= 400) {
      return {
        origin,
        fetched: true,
        rules: [{ allow: false, path: '/' }],
        sitemaps: [],
        crawlDelaySec: null,
        reason: `robots.txt returned HTTP ${res.status} — staying out`,
      };
    }
    body = res.body;
  } catch (err) {
    if (err instanceof FetchError) {
      return {
        origin,
        fetched: false,
        rules: [],
        sitemaps: [],
        crawlDelaySec: null,
        reason: `robots.txt unreachable (${err.message})`,
      };
    }
    throw err;
  }

  interface Group {
    userAgents: string[];
    rules: Rule[];
    crawlDelaySec: number | null;
  }
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  let current: Group | null = null;
  let lastWasUA = false;

  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (field === 'user-agent') {
      if (current && lastWasUA) {
        current.userAgents.push(value.toLowerCase());
      } else {
        current = { userAgents: [value.toLowerCase()], rules: [], crawlDelaySec: null };
        groups.push(current);
      }
      lastWasUA = true;
    } else if (field === 'allow' || field === 'disallow') {
      lastWasUA = false;
      if (!current) {
        current = { userAgents: ['*'], rules: [], crawlDelaySec: null };
        groups.push(current);
      }
      if (value !== '') current.rules.push({ allow: field === 'allow', path: value });
    } else if (field === 'sitemap') {
      lastWasUA = false;
      sitemaps.push(value);
    } else if (field === 'crawl-delay') {
      lastWasUA = false;
      const n = parseFloat(value);
      if (current && !Number.isNaN(n)) current.crawlDelaySec = n;
    } else {
      lastWasUA = false;
    }
  }

  const applicable =
    groups.find((g) => g.userAgents.some((ua) => ua !== '*' && 'aimarketingautopilot/1.0'.includes(ua))) ??
    groups.find((g) => g.userAgents.includes('*')) ??
    null;

  if (!applicable || applicable.rules.length === 0) {
    return {
      origin,
      fetched: true,
      rules: [],
      sitemaps,
      crawlDelaySec: applicable?.crawlDelaySec ?? null,
      reason: 'robots.txt has no applicable restrictions',
    };
  }

  return {
    origin,
    fetched: true,
    rules: applicable.rules,
    sitemaps,
    crawlDelaySec: applicable.crawlDelaySec,
    reason: 'robots.txt rules loaded',
  };
}
