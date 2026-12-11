import type { SKRSContext2D } from '@napi-rs/canvas';

// ─────────────────────────────────────────────────────────────────────────────
// Poster design styles. Each style defines palette, background painter,
// and layout flavor. All styles keep the REAL product image as the hero.
// ─────────────────────────────────────────────────────────────────────────────

export interface PosterStyleDef {
  id: string;
  name: string;
  description: string;
  bg: (ctx: SKRSContext2D, w: number, h: number) => void;
  ink: string;
  inkSoft: string;
  accent: string;
  accentInk: string;
  cardBg: string;
  headlineFont: string;
  bodyFont: string;
  frameShadow: boolean;
  badge: string | null;
}

export const POSTER_STYLES: PosterStyleDef[] = [
  {
    id: 'minimal',
    name: 'Minimal',
    description: 'Airy whitespace, single accent, understated type.',
    bg: (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#f7f7fb');
      g.addColorStop(1, '#ebebf2');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(109,92,255,0.06)';
      ctx.beginPath();
      ctx.arc(w * 0.85, h * 0.12, w * 0.35, 0, Math.PI * 2);
      ctx.fill();
    },
    ink: '#14141c',
    inkSoft: '#5a5a6e',
    accent: '#6d5cff',
    accentInk: '#ffffff',
    cardBg: '#ffffff',
    headlineFont: 'Poppins',
    bodyFont: 'Inter',
    frameShadow: true,
    badge: null,
  },
  {
    id: 'modern',
    name: 'Modern',
    description: 'Gradient mesh, bold geometry, confident type.',
    bg: (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#12142b');
      g.addColorStop(0.55, '#1c1f45');
      g.addColorStop(1, '#2a1f5e');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(109,92,255,0.35)';
      ctx.beginPath();
      ctx.arc(w * 0.9, h * 0.08, w * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(76,201,240,0.18)';
      ctx.beginPath();
      ctx.arc(w * 0.06, h * 0.9, w * 0.28, 0, Math.PI * 2);
      ctx.fill();
    },
    ink: '#f4f4ff',
    inkSoft: '#b7b8d8',
    accent: '#8b7cff',
    accentInk: '#10122b',
    cardBg: 'rgba(255,255,255,0.06)',
    headlineFont: 'Poppins',
    bodyFont: 'Inter',
    frameShadow: true,
    badge: 'NEW DROP',
  },
  {
    id: 'premium',
    name: 'Premium',
    description: 'Deep charcoal, gold accents, editorial serif feel.',
    bg: (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#141110');
      g.addColorStop(1, '#221b14');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(214,178,106,0.5)';
      ctx.lineWidth = 3;
      ctx.strokeRect(46, 46, w - 92, h - 92);
    },
    ink: '#f5ead7',
    inkSoft: '#c9b896',
    accent: '#d6b26a',
    accentInk: '#191309',
    cardBg: 'rgba(214,178,106,0.08)',
    headlineFont: 'Poppins',
    bodyFont: 'Inter',
    frameShadow: true,
    badge: 'PREMIUM PICK',
  },
  {
    id: 'lifestyle',
    name: 'Lifestyle',
    description: 'Warm tones, soft shapes, human feel.',
    bg: (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#fdeede');
      g.addColorStop(1, '#f7d9c4');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255,138,101,0.25)';
      ctx.beginPath();
      ctx.arc(w * 0.12, h * 0.1, w * 0.22, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,199,143,0.35)';
      ctx.beginPath();
      ctx.arc(w * 0.92, h * 0.85, w * 0.3, 0, Math.PI * 2);
      ctx.fill();
    },
    ink: '#3b2a20',
    inkSoft: '#7c5c47',
    accent: '#e0714a',
    accentInk: '#fff6ef',
    cardBg: '#fffaf4',
    headlineFont: 'Poppins',
    bodyFont: 'Inter',
    frameShadow: true,
    badge: 'HANDPICKED',
  },
  {
    id: 'bold',
    name: 'Bold Advertising',
    description: 'High-contrast, loud color blocks, stop-the-scroll.',
    bg: (ctx, w, h) => {
      ctx.fillStyle = '#ffdd33';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#111111';
      ctx.fillRect(0, h * 0.62, w, h * 0.38);
      ctx.fillStyle = '#ff4d6d';
      ctx.beginPath();
      ctx.moveTo(w, 0);
      ctx.lineTo(w, h * 0.3);
      ctx.lineTo(w * 0.55, 0);
      ctx.closePath();
      ctx.fill();
    },
    ink: '#111111',
    inkSoft: '#3a3a3a',
    accent: '#ff4d6d',
    accentInk: '#ffffff',
    cardBg: '#ffffff',
    headlineFont: 'Poppins',
    bodyFont: 'Inter',
    frameShadow: true,
    badge: 'TODAY ONLY',
  },
  {
    id: 'clean',
    name: 'Clean Commercial',
    description: 'Bright studio look, product-catalog clarity.',
    bg: (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h * 0.36, w * 0.1, w / 2, h * 0.4, w * 1.1);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(1, '#dde3ee');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#1f2a44';
      ctx.fillRect(0, h * 0.86, w, h * 0.14);
    },
    ink: '#17233d',
    inkSoft: '#4c5b77',
    accent: '#246bfd',
    accentInk: '#ffffff',
    cardBg: '#ffffff',
    headlineFont: 'Poppins',
    bodyFont: 'Inter',
    frameShadow: true,
    badge: null,
  },
];

export function styleById(id: string): PosterStyleDef {
  return POSTER_STYLES.find((s) => s.id === id) ?? POSTER_STYLES[1];
}
