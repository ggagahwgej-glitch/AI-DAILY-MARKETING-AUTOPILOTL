import type { CreativeBrief, Product, VideoBlueprint, VideoScene, VideoSettings, WebsiteConfig } from '../types';
import { hashId } from '../store';
import { domainOf } from '../scanner/fetcher';

// ─────────────────────────────────────────────────────────────────────────────
// Video Blueprint Generator — scene-by-scene production plan (15–30 s).
// Every scene carries all 10 required production fields.
// The actual product must look like the original product — image/video prompts
// explicitly instruct engines to use the provided reference image unchanged.
// ─────────────────────────────────────────────────────────────────────────────

interface SceneArchetype {
  key: 'hook' | 'reveal' | 'highlights' | 'context' | 'cta';
  fill: (
    product: Product,
    config: WebsiteConfig,
    ctx: { style: VideoSettings['style']; highlight: string | null; idx: number; total: number },
  ) => Omit<VideoScene, 'id' | 'durationSec' | 'transition'>;
}

const ARCHETYPES: Record<SceneArchetype['key'], SceneArchetype> = {
  hook: {
    key: 'hook',
    fill: (product, _c, { style }) => ({
      visualDescription:
        style === 'reel'
          ? `Fast-cut teaser: blurred shapes resolve into the real product photo of "${product.name}", punchy text slamming on screen.`
          : `Opening frame: elegant reveal of the real product photo of "${product.name}" emerging from shadow/soft blur.`,
      cameraAngle: style === 'minimal' ? 'Front-on, eye level' : 'Three-quarter hero angle',
      cameraMovement: style === 'reel' ? 'Rapid push-in with quick whip transition' : 'Slow cinematic push-in (Ken Burns)',
      lighting: style === 'cinematic' ? 'Dramatic rim light, deep shadows' : 'Soft studio key light with gentle falloff',
      background:
        style === 'lifestyle' ? 'Warm blurred living-space tones' : 'Clean gradient backdrop matching brand palette',
      imagePrompt: `Use the supplied product photo of "${product.name}" EXACTLY as it is — same colors, shape and details. Do not redesign the product. Dramatic studio backdrop, cinematic lighting, space at top for headline text.`,
      videoPrompt: `5-second shot of the REAL product from the supplied photo, camera slowly pushes in, light sweeps across. Product details must remain identical to the photo. No morphing, no redesign.`,
      textOverlay: product.name,
    }),
  },
  reveal: {
    key: 'reveal',
    fill: (product, _c, { style }) => ({
      visualDescription: `Clean product presentation: the actual product image of "${product.name}" centered on a ${style === 'cinematic' ? 'refined dark podium' : 'clean bright surface'} with subtle floating accent shapes.`,
      cameraAngle: 'Centered hero shot, slight low angle for presence',
      cameraMovement: style === 'reel' ? 'Quick orbit-left cut' : 'Gentle lateral slide',
      lighting: 'Even softbox lighting, no harsh shadows on product',
      background: style === 'lifestyle' ? 'Soft-focus home interior' : 'Minimal gradient studio backdrop',
      imagePrompt: `Use the supplied product photo of "${product.name}" unchanged and identical. Place on a subtle podium with soft reflections. Magazine-clean composition.`,
      videoPrompt: `Real product (from supplied photo) on a podium, gentle camera slide left-to-right, soft light breathing effect. Keep product pixel-faithful.`,
      textOverlay: product.price?.value ? `${product.price.value}${product.price.currency ? ' ' + product.price.currency : ''}` : (product.category ?? 'Featured find'),
    }),
  },
  highlights: {
    key: 'highlights',
    fill: (product, _c, { highlight, style }) => ({
      visualDescription: `Detail scene: close view of the product photo with animated callout text${highlight ? `: "${highlight}"` : ''}.`,
      cameraAngle: 'Close-up detail angle',
      cameraMovement: 'Slow zoom toward a key area of the product',
      lighting: 'Bright, clarity-focused lighting',
      background: 'Blurred brand-color wash so the product pops',
      imagePrompt: `Use the supplied product photo of "${product.name}" EXACTLY — no changes to the product. Extreme clarity, macro feel, space on the left for a callout card.`,
      videoPrompt: `Slow macro push-in over the real product photo; callout text animates in beside it. Product must remain identical to the photo.`,
      textOverlay: highlight ?? product.highlights[0] ?? product.name,
    }),
  },
  context: {
    key: 'context',
    fill: (product, config, { style }) => ({
      visualDescription:
        style === 'lifestyle'
          ? `The product photo composited into a warm everyday scene (desk / home / on-the-go) as a hero object.`
          : `Product photo on a clean surface with light lifestyle props blurred in background.`,
      cameraAngle: 'Over-the-shoulder / user point of view',
      cameraMovement: style === 'reel' ? 'Handheld-style quick pan' : 'Slow drift right',
      lighting: style === 'lifestyle' ? 'Golden-hour window light' : 'Neutral daylight',
      background: style === 'lifestyle' ? 'Cozy blurred interior' : 'Soft neutral studio',
      imagePrompt: `Composite the supplied REAL product photo of "${product.name}" into a lifestyle scene. The product itself must stay identical — do not alter its design, colors or proportions.`,
      videoPrompt: `Lifestyle pan across a scene featuring the real product from the photo as the focal object. Product stays true to the photo.`,
      textOverlay: `Found on ${config.name || domainOf(config.url) || 'our website'}`,
    }),
  },
  cta: {
    key: 'cta',
    fill: (product, config) => ({
      visualDescription: `End card: bold branded CTA screen with website name and URL, product thumbnail of "${product.name}" beside it.`,
      cameraAngle: 'Flat graphic composition',
      cameraMovement: 'Static with subtle text animation',
      lighting: 'N/A — graphic card',
      background: 'Brand gradient with accent shapes',
      imagePrompt: `Small thumbnail of the supplied product photo of "${product.name}" on a branded end card. Product must be identical to the photo.`,
      videoPrompt: `Animated end card: CTA text fades/slides in over brand gradient, real product thumbnail at side. 4 seconds.`,
      textOverlay: `Shop now at ${config.ctaUrl || config.url || domainOf(config.url)}`,
    }),
  },
};

interface StylePlan {
  scenes: { key: SceneArchetype['key']; share: number }[];
  voicePace: 'slow' | 'normal' | 'fast';
}

const STYLE_PLANS: Record<VideoSettings['style'], StylePlan> = {
  cinematic: {
    scenes: [
      { key: 'hook', share: 0.2 },
      { key: 'reveal', share: 0.22 },
      { key: 'highlights', share: 0.22 },
      { key: 'context', share: 0.18 },
      { key: 'cta', share: 0.18 },
    ],
    voicePace: 'slow',
  },
  minimal: {
    scenes: [
      { key: 'hook', share: 0.18 },
      { key: 'reveal', share: 0.27 },
      { key: 'highlights', share: 0.27 },
      { key: 'cta', share: 0.28 },
    ],
    voicePace: 'normal',
  },
  lifestyle: {
    scenes: [
      { key: 'hook', share: 0.17 },
      { key: 'context', share: 0.25 },
      { key: 'reveal', share: 0.2 },
      { key: 'highlights', share: 0.18 },
      { key: 'cta', share: 0.2 },
    ],
    voicePace: 'normal',
  },
  reel: {
    scenes: [
      { key: 'hook', share: 0.13 },
      { key: 'reveal', share: 0.18 },
      { key: 'highlights', share: 0.22 },
      { key: 'highlights', share: 0.17 },
      { key: 'context', share: 0.13 },
      { key: 'cta', share: 0.17 },
    ],
    voicePace: 'fast',
  },
  slideshow: {
    scenes: [
      { key: 'hook', share: 0.18 },
      { key: 'reveal', share: 0.22 },
      { key: 'highlights', share: 0.22 },
      { key: 'context', share: 0.16 },
      { key: 'cta', share: 0.22 },
    ],
    voicePace: 'normal',
  },
};

const TRANSITIONS = ['crossfade', 'dip-to-brand', 'slide-left', 'soft-flash', 'fade'];

export function buildBlueprint(
  product: Product,
  config: WebsiteConfig,
  style: VideoSettings['style'],
  durationSec: number,
  brief?: CreativeBrief,
  language: 'en' | 'hi' = 'en',
): VideoBlueprint {
  const plan = STYLE_PLANS[brief?.video.style ?? style];
  const scenes: VideoScene[] = [];
  let idx = 0;

  const highlightPool = product.highlights.length > 0 ? product.highlights : [product.description?.slice(0, 100) ?? product.name];

  plan.scenes.forEach((entry, i) => {
    const highlight = entry.key === 'highlights' ? highlightPool[idx % highlightPool.length] : null;
    const filled = ARCHETYPES[entry.key].fill(product, config, { style: brief?.video.style ?? style, highlight, idx, total: plan.scenes.length });
    // Creative Director direction — concept/angle woven into every scene
    if (brief) {
      const conceptLine = `Creative concept: "${brief.concept}" — ${brief.angle}. Audience: ${brief.audience}. Pacing: ${brief.video.pacing}.`;
      filled.imagePrompt = `${filled.imagePrompt} ${conceptLine}`;
      filled.videoPrompt = `${filled.videoPrompt} ${conceptLine}`;
      if (i === 0) {
        filled.textOverlay = brief.hook.slice(0, 90) || filled.textOverlay;
        filled.visualDescription = `${brief.video.opening} ${filled.visualDescription}`;
      }
      if (entry.key === 'cta') {
        filled.visualDescription = `${filled.visualDescription} CTA placement: ${brief.video.ctaPlacement}.`;
      }
    }
    scenes.push({
      id: ++idx,
      durationSec: Math.max(3, Math.round(durationSec * entry.share * 2) / 2),
      transition: i === plan.scenes.length - 1 ? 'fade-out' : TRANSITIONS[i % TRANSITIONS.length],
      ...filled,
    });
  });

  // Normalize total duration to exactly the target (3–5 s per scene)
  const total = scenes.reduce((s, sc) => s + sc.durationSec, 0);
  const drift = durationSec - total;
  if (Math.abs(drift) >= 0.5) {
    scenes[Math.floor(scenes.length / 2)].durationSec = Math.max(3, scenes[Math.floor(scenes.length / 2)].durationSec + drift);
  }

  const site = config.name || domainOf(config.url) || 'our website';
  const priceLine = product.price?.value
    ? `${product.price.value}${product.price.currency ? ' ' + product.price.currency : ''}`
    : '';
  const highlight = product.highlights[0] ? product.highlights[0] : (product.description?.slice(0, 110) ?? '');
  // Conversational script — real words a friend would use (owner: "tone,
  // bolne ka tarika, words — sab improve"). Natural rhythm, warm, human.
  const voiceoverScript =
    language === 'hi'
      ? [
          'Sunie, ek minute — agar aap yeh dhoondh rahe the, toh sunte jaiye.',
          `Yeh hai ${product.name}.`,
          highlight,
          priceLine ? `Aur haan, price hai sirf ${priceLine}.` : '',
          `${site} pe abhi mil jayegi.`,
          'Link wahi hai neeche — ek baar dekh lijiye, pasand aa jayegi.',
        ]
          .filter(Boolean)
          .join(' ')
      : [
          'Hey, quick one — if you have been looking for this, listen in.',
          `This is ${product.name}.`,
          highlight,
          priceLine ? `And the price? Just ${priceLine}.` : '',
          `You will find it on ${site}.`,
          'The link is right below — take a look, you will like it.',
        ]
          .filter(Boolean)
          .join(' ');

  return {
    id: hashId(`${product.id}:${style}:${Date.now()}`),
    productId: product.id,
    style,
    totalDurationSec: durationSec,
    aspect: '9:16',
    resolution: '1080x1920',
    voiceoverScript,
    scenes,
    createdAt: new Date().toISOString(),
  };
}
