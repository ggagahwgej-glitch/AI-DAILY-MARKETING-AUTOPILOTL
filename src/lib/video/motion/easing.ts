/** Graph-editor easing curves — the difference between "robot" and "pro". */

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** progress 0..1 inside a duration starting at t0 */
export function seg(t: number, t0: number, dur: number): number {
  return clamp((t - t0) / Math.max(0.0001, dur), 0, 1);
}

export function smoothstep(u: number): number {
  const x = clamp(u, 0, 1);
  return x * x * (3 - 2 * x);
}

export function easeOutCubic(u: number): number {
  const x = clamp(u, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

export function easeOutQuint(u: number): number {
  const x = clamp(u, 0, 1);
  return 1 - Math.pow(1 - x, 5);
}

export function easeOutExpo(u: number): number {
  const x = clamp(u, 0, 1);
  return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

export function easeInCubic(u: number): number {
  const x = clamp(u, 0, 1);
  return x * x * x;
}

export function easeInOutCubic(u: number): number {
  const x = clamp(u, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeInOutQuint(u: number): number {
  const x = clamp(u, 0, 1);
  return x < 0.5 ? 16 * x * x * x * x * x : 1 - Math.pow(-2 * x + 2, 5) / 2;
}

/** Damped spring settle — overshoots then locks (badge pops, card slams). */
export function spring(u: number, freq = 2.6, damp = 5.2): number {
  const x = clamp(u, 0, 1);
  if (x >= 1) return 1;
  return 1 - Math.exp(-damp * x) * Math.cos(freq * Math.PI * x);
}

/** Subtle decaying shake after an impact at t0. */
export function shake(t: number, t0: number, amp: number, decay = 6): number {
  const dt = t - t0;
  if (dt < 0 || dt > 0.6) return 0;
  return Math.sin(dt * 42) * amp * Math.exp(-decay * dt);
}
