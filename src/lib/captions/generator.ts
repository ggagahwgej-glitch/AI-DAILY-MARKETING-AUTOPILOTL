import type { CaptionVariant, PlatformCaption, Product, WebsiteConfig } from '../types';
import { executeWithFallback, type ProviderCall } from '../providers/manager';
import { providerInfo } from '../providers/registry';
import { TEXT_RUNNERS, type TextGenInput } from '../providers/text';
import { domainOf } from '../scanner/fetcher';
import { hashId } from '../store';

// ─────────────────────────────────────────────────────────────────────────────
// Caption generator: 3 variations (curiosity / product / lifestyle),
// platform-adapted. Deterministic composer uses only real product data.
// ─────────────────────────────────────────────────────────────────────────────

function hashtagsFor(product: Product, siteName: string): string[] {
  const tags = new Set<string>();
  const words = product.name
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3)
    .slice(0, 3);
  for (const w of words) tags.add(`#${w.toLowerCase().replace(/\s+/g, '')}`);
  if (product.category) tags.add(`#${product.category.toLowerCase().replace(/[^a-z0-9]/g, '')}`);
  if (product.brand) tags.add(`#${product.brand.toLowerCase().replace(/[^a-z0-9]/g, '')}`);
  tags.add(`#${siteName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'shop'}`);
  tags.add('#shoponline');
  tags.add('#findyours');
  return [...tags].filter((t) => t.length > 2 && t.length <= 30).slice(0, 8);
}

function ctaLine(config: WebsiteConfig, short = false): string {
  const domain = domainOf(config.ctaUrl || config.url);
  return short ? `Shop: ${config.ctaUrl || config.url}` : `Explore it here → ${config.ctaUrl || config.url}${domain ? ` (${domain})` : ''}`;
}

function cleanDescription(product: Product, max = 160): string {
  if (!product.description) return '';
  const s = product.description.replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  // Truncate at a word boundary — never mid-word ("…pincode-based deliver").
  const cut = s.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > 60 ? lastSpace : max).replace(/[,;:\-–]$/, '')}…`;
}

function firstHighlights(product: Product, n = 2): string[] {
  return product.highlights.slice(0, n);
}

/** Deterministic, honest composer — the always-available fallback. */
export function composeCaptions(product: Product, config: WebsiteConfig): CaptionVariant[] {
  const site = config.name || domainOf(config.url) || 'our store';
  const cta = ctaLine(config);
  const tags = hashtagsFor(product, site);
  const tagLine = tags.join(' ');
  const highlights = firstHighlights(product);
  const descBit = cleanDescription(product);

  // 1. Curiosity-based
  const curiosity: string[] = [
    `There's a reason "${product.name}" keeps catching eyes. 👀`,
  ];
  if (product.rating) curiosity.push(`★ ${product.rating} rated`);
  if (descBit) curiosity.push(descBit);
  for (const h of highlights) curiosity.push(`• ${h}`);
  curiosity.push(`Curated from verified real buyer reviews — only 4★+ rated picks make the cut, so you skip the low-quality or defective stuff.`);
  curiosity.push(`See what it's all about on ${site}.`);
  curiosity.push(cta);
  curiosity.push(tagLine);

  // 2. Product-focused
  const productLines: string[] = [`Say hello to "${product.name}".`];
  if (product.brand) productLines.push(`By ${product.brand}.`);
  if (product.rating) productLines.push(`★ ${product.rating} from verified real buyers.`);
  if (product.price?.value) productLines.push(`Listed at ${product.price.value}${product.price.currency ? ' ' + product.price.currency : ''}.`);
  if (descBit) productLines.push(descBit);
  for (const h of highlights) productLines.push(`✓ ${h}`);
  productLines.push(`Every pick is curated from verified real buyer reviews (4★+ only) — quality you can trust.`);
  productLines.push(`Full details on ${site}.`);
  productLines.push(cta);
  productLines.push(tagLine);

  // 3. Lifestyle-focused
  const lifeLines: string[] = [`Some finds just fit right into your day. ✨`];
  lifeLines.push(`"${product.name}" is one of them.`);
  if (product.rating) lifeLines.push(`★ ${product.rating} rated by verified real buyers${product.price?.value ? ` · ${product.price.value}` : ''}.`);
  if (highlights[0]) lifeLines.push(highlights[0]);
  if (descBit) lifeLines.push(descBit);
  lifeLines.push(`Find it on ${site} — where every listing is curated from verified real buyer reviews (4★+ only).`);
  lifeLines.push(cta);
  lifeLines.push(tagLine);

  return [
    { style: 'curiosity', caption: curiosity.join('\n'), hashtags: tags, cta },
    { style: 'product', caption: productLines.join('\n'), hashtags: tags, cta },
    { style: 'lifestyle', caption: lifeLines.join('\n'), hashtags: tags, cta },
  ];
}

const STYLE_TASKS: Record<CaptionVariant['style'], string> = {
  curiosity:
    'Write ONE social media caption (max 600 characters) with a curiosity hook opening, 2-3 short persuasive lines using ONLY the listed facts, then the CTA line with the CTA LINK exactly as provided, then 5-7 hashtags. Style: curiosity-based.',
  product:
    'Write ONE social media caption (max 600 characters) focused on the product itself: what it is, listed price if present, and its verbatim highlights as bullet lines, then the CTA with the CTA LINK exactly as provided, then 5-7 hashtags. Style: product-focused.',
  lifestyle:
    'Write ONE social media caption (max 600 characters) that places the product naturally into everyday life WITHOUT claiming specific benefits that are not in the facts, then the CTA with the CTA LINK exactly as provided, then 5-7 hashtags. Style: lifestyle-focused.',
};

export async function generateCaptions(
  product: Product,
  config: WebsiteConfig,
  tone: string,
): Promise<{ variants: CaptionVariant[]; attempts: { provider: string; ok: boolean; message: string }[]; provider: string | null }> {
  const composed = composeCaptions(product, config);
  const input: TextGenInput = {
    product,
    task: 'see per-style tasks',
    siteName: config.name || domainOf(config.url) || 'our store',
    ctaUrl: config.ctaUrl || config.url,
    tone,
  };

  const calls: ProviderCall<string>[] = TEXT_RUNNERS.filter((r) => r.id !== 'template-composer').map((r) => ({
    info: providerInfo(r.id)!,
    run: () => r.run({ ...input, task: STYLE_TASKS.curiosity + ' Return ONLY the caption text.' }),
  }));
  calls.push({
    info: providerInfo('template-composer')!,
    run: async () => composed[0].caption,
  });

  const result = await executeWithFallback('text', calls);

  if (!result.ok || !result.providerId || result.providerId === 'template-composer') {
    return { variants: composed, attempts: result.attempts, provider: 'Local Template Composer (offline)' };
  }

  // LLM succeeded for the curiosity style — generate the other two styles with
  // the SAME provider, falling back to the composer per-style on any failure.
  const succeeded = TEXT_RUNNERS.find((r) => r.id === result.providerId);
  const variants: CaptionVariant[] = [
    { style: 'curiosity', caption: result.value ?? composed[0].caption, hashtags: hashtagsFor(product, input.siteName), cta: ctaLine(config) },
  ];
  for (const style of ['product', 'lifestyle'] as const) {
    try {
      if (!succeeded) throw new Error('provider runner missing');
      const text = await succeeded.run({ ...input, task: STYLE_TASKS[style] + ' Return ONLY the caption text.' });
      variants.push({ style, caption: text, hashtags: hashtagsFor(product, input.siteName), cta: ctaLine(config) });
    } catch {
      const fallback = composed.find((c) => c.style === style)!;
      variants.push(fallback);
    }
  }
  return { variants, attempts: result.attempts, provider: result.provider };
}

// ── Platform adaptation ──────────────────────────────────────────────────────

const PLATFORM_RULES: Record<string, { max: number; hashtags: number; note: string }> = {
  instagram: { max: 2200, hashtags: 10, note: 'Hook in first line; link goes in bio / stories' },
  facebook: { max: 1500, hashtags: 3, note: 'Longer storytelling works; link directly in post' },
  'youtube-shorts': { max: 100, hashtags: 3, note: 'Title = hook; description carries the link' },
  pinterest: { max: 500, hashtags: 5, note: 'Keyword-rich description; link on the Pin' },
  x: { max: 280, hashtags: 2, note: 'Tight hook + link; thread for more detail' },
};

export function adaptToPlatform(variant: CaptionVariant, platform: string, config: WebsiteConfig): PlatformCaption {
  const rules = PLATFORM_RULES[platform] ?? { max: 1000, hashtags: 5, note: '' };
  const link = config.ctaUrl || config.url;
  const tags = variant.hashtags.slice(0, rules.hashtags);
  const tagText = tags.join(' ');

  let body = variant.caption.replace(/\n+/g, '\n').trim();

  if (platform === 'youtube-shorts') {
    const firstLine = body.split('\n')[0].slice(0, rules.max - link.length - 10);
    return {
      platform,
      text: `${firstLine}\n\nWatch & shop → ${link}\n${tagText}`,
      hashtags: tags,
      charCount: 0,
    };
  }

  if (platform === 'x') {
    const hook = body.split('\n')[0].slice(0, 120);
    let text = `${hook}\n${link}\n${tagText}`;
    if (text.length > rules.max) text = `${hook.slice(0, rules.max - link.length - tags.join(' ').length - 6)}\n${link}\n${tagText}`;
    return { platform, text, hashtags: tags, charCount: text.length };
  }

  // Trim to platform budget while keeping CTA + tags
  const budget = rules.max - tagText.length - link.length - 8;
  if (body.length > budget) body = `${body.slice(0, budget - 1).trimEnd()}…`;
  const text = `${body}\n\n${tagText}`;
  return { platform, text, hashtags: tags, charCount: text.length };
}

export function captionSetId(productId: string, date: string): string {
  return hashId(`${productId}:${date}:captions`);
}
