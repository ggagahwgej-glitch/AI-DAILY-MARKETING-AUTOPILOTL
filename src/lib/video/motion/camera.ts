/**
 * HIGGSFIELD-STYLE CAMERA PRESETS — a named vocabulary of cinematic moves.
 * Every scene pulls one; the director alternates them so no two neighbouring
 * shots share a move. All transforms return at time t∈[0,dur].
 */
import { clamp, lerp, easeOutExpo, easeOutQuint, easeInOutQuint, seg, smoothstep } from './easing';

export type CameraPreset = 'pushIn' | 'whipSettle' | 'crashZoom' | 'orbit' | 'dollZoom' | 'fpvFly' | 'drift' | 'tiltRise';

export interface CamTransform {
  scale: number;
  rot: number; // radians
  tx: number;
  ty: number;
  skewX: number;
}

const IDENTITY: CamTransform = { scale: 1, rot: 0, tx: 0, ty: 0, skewX: 0 };

export function cameraTransform(preset: CameraPreset, t: number, dur: number): CamTransform {
  const u = clamp(t / Math.max(0.001, dur), 0, 1);
  switch (preset) {
    case 'crashZoom': {
      const e = easeOutQuint(seg(t, 0, 0.5));
      return { scale: lerp(1.16, 1, e) * (1 + 0.05 * u), rot: lerp(0.02, 0, e), tx: 0, ty: 0, skewX: 0 };
    }
    case 'whipSettle': {
      const e = easeOutExpo(seg(t, 0, 0.42));
      return { scale: 1 + 0.05 * u, rot: lerp(0.035, 0.012, e), tx: lerp(140, 0, e), ty: 0, skewX: lerp(-0.05, 0, e) };
    }
    case 'orbit': {
      // Fake 3D orbit: rotate + horizontal squash + lateral slide.
      const a = lerp(-0.55, 0.55, smoothstep(u));
      return {
        scale: 1 + 0.06 * Math.cos(a * 1.2) + 0.03 * u,
        rot: a * 0.11,
        tx: Math.sin(a) * 62,
        ty: -8 * Math.cos(a * 1.6),
        skewX: Math.sin(a) * 0.055,
      };
    }
    case 'dollZoom': {
      // Vertigo: scale settles fast while rotation creeps the other way.
      const e = easeOutExpo(seg(t, 0, 0.62));
      return { scale: lerp(1.2, 1.02, e) + 0.03 * u, rot: lerp(-0.03, 0.012, e), tx: 0, ty: lerp(46, 0, e), skewX: 0 };
    }
    case 'fpvFly': {
      // Drone swoop: enters high/tilted, dives into the hero frame.
      const e = easeInOutQuint(u);
      return { scale: lerp(0.82, 1.06, e), rot: lerp(0.14, 0.008, e), tx: lerp(-130, 8, e), ty: lerp(-150, 0, e), skewX: lerp(0.06, 0, e) };
    }
    case 'tiltRise': {
      const e = easeOutQuint(seg(t, 0, 0.75));
      return { scale: 1 + 0.07 * u, rot: lerp(-0.06, 0, e), tx: 0, ty: lerp(110, 0, e), skewX: 0 };
    }
    case 'drift': {
      const a = u * Math.PI * 0.8;
      return { scale: 1 + 0.06 * u, rot: 0.014 * Math.sin(a), tx: 40 * Math.sin(a * 0.9), ty: -16 * u, skewX: 0 };
    }
    case 'pushIn':
    default: {
      const e = smoothstep(u);
      return { scale: 1 + 0.055 * e, rot: 0, tx: 0, ty: 0, skewX: 0 };
    }
  }
}

/** Apply a camera transform around a focal point. */
export function applyCam(
  ctx: ReturnType<import('@napi-rs/canvas').Canvas['getContext']>,
  cam: CamTransform,
  fx: number,
  fy: number,
): void {
  ctx.translate(cam.tx, cam.ty);
  ctx.translate(fx, fy);
  ctx.rotate(cam.rot);
  ctx.transform(1, 0, cam.skewX, 1, 0, 0);
  ctx.scale(cam.scale, cam.scale);
  ctx.translate(-fx, -fy);
}

/** Director schedule — scene-index → preset. Never repeats back-to-back. */
export const CAM_SCHEDULE: CameraPreset[] = [
  'crashZoom', // productA #1
  'orbit', // productB #1
  'whipSettle', // productA #2
  'dollZoom', // productB #2
  'fpvFly', // productA #3
  'tiltRise', // productB #3
  'crashZoom', // productA #4
  'drift', // productB #4
  'whipSettle', // productA #5
  'orbit', // productB #5
];
export function camFor(productIdx: number, isBenefit: boolean): CameraPreset {
  return CAM_SCHEDULE[(productIdx * 2 + (isBenefit ? 1 : 0)) % CAM_SCHEDULE.length];
}

export { IDENTITY };
