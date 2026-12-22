import type { Transform } from '../types';
import { DEFAULT_TF } from '../types';
import type { ClipLook } from '../lib/visualEffects';
import { processVisual } from './visualEffects';

export const tfOf = (tf: Partial<Transform> | undefined): Transform => ({ ...DEFAULT_TF, ...tf });

export function isDefaultTf(tf: Partial<Transform> | undefined): boolean {
  if (!tf) return true;
  const t = tfOf(tf);
  return (Object.keys(DEFAULT_TF) as (keyof Transform)[]).every((k) => Math.abs(t[k] - DEFAULT_TF[k]) < 1e-9);
}

/** Where a picture of sw×sh lands in a W×H frame: full (uncropped) rect, its centre and the visible (cropped) part. */
export function layout(sw: number, sh: number, W: number, H: number, tf: Transform) {
  const s0 = Math.min(W / sw, H / sh) * Math.max(0.01, tf.scale);
  const w = sw * s0;
  const h = sh * s0;
  const cx = W / 2 + tf.x * W;
  const cy = H / 2 + tf.y * H;
  const l = clamp01(tf.cropL);
  const r = clamp01(Math.min(tf.cropR, 1 - l));
  const t = clamp01(tf.cropT);
  const b = clamp01(Math.min(tf.cropB, 1 - t));
  return {
    w,
    h,
    cx,
    cy,
    /** source rect */
    src: { x: l * sw, y: t * sh, w: sw * (1 - l - r), h: sh * (1 - t - b) },
    /** destination rect relative to the centre (before rotation) */
    dst: { x: -w / 2 + l * w, y: -h / 2 + t * h, w: w * (1 - l - r), h: h * (1 - t - b) },
  };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Draws a video picture with its transform; default transform = fit and centre (letterbox). */
export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function drawClip(g: Ctx2D, src: CanvasImageSource, sw: number, sh: number, W: number, H: number, tf?: Partial<Transform>, look?: ClipLook, time=0, strictEffects=false) {
  if (!sw || !sh) return;
  const t = tfOf(tf);
  const L = layout(sw, sh, W, H, t);
  if (L.src.w <= 0 || L.src.h <= 0 || t.opacity <= 0) return;
  let picture = src;
  try { picture=processVisual(src,sw,sh,look,time); }
  catch(error) {
    // A saved project may be opened on a browser without a GPU. Keep preview usable;
    // never silently omit adjustments from a rendered file.
    if(strictEffects) throw error;
  }
  g.save();
  g.globalCompositeOperation=look?.blend??'source-over';
  g.globalAlpha = Math.min(1, Math.max(0, t.opacity));
  g.translate(L.cx, L.cy);
  if (t.rotation) g.rotate((t.rotation * Math.PI) / 180);
  g.drawImage(picture, L.src.x, L.src.y, L.src.w, L.src.h, L.dst.x, L.dst.y, L.dst.w, L.dst.h);
  g.restore();
}

/** Is the point (px, py) in frame pixels on the visible part of the clip? */
export function hitClip(px: number, py: number, sw: number, sh: number, W: number, H: number, tf?: Partial<Transform>): boolean {
  const t = tfOf(tf);
  const L = layout(sw, sh, W, H, t);
  const a = (-t.rotation * Math.PI) / 180;
  const dx = px - L.cx;
  const dy = py - L.cy;
  const x = dx * Math.cos(a) - dy * Math.sin(a);
  const y = dx * Math.sin(a) + dy * Math.cos(a);
  return x >= L.dst.x && x <= L.dst.x + L.dst.w && y >= L.dst.y && y <= L.dst.y + L.dst.h;
}
