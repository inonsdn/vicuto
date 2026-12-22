import type { Clip } from '../types';

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;
export const clampRate = (rate: number) => Number.isFinite(rate) ? Math.min(MAX_SPEED, Math.max(MIN_SPEED, rate)) : 1;
export const isFrozen = (c: Clip) => typeof c.freezeFrame === 'number' && Number.isFinite(c.freezeFrame);
const timeless = (c: Clip) => !!c.text || c.still || isFrozen(c);
export const isReversed = (c: Clip) => !timeless(c) && c.reverse === true;
export const hasRamp = (c: Clip) => !timeless(c) && !!c.speedRamp;
const rates = (c: Clip): [number, number] => timeless(c) ? [1, 1] : c.speedRamp
  ? [clampRate(c.speedRamp.start), clampRate(c.speedRamp.end)]
  : [clampRate(c.speed ?? 1), clampRate(c.speed ?? 1)];
/** Mean playback rate: the source span divided by timeline duration. */
export const clipSpeed = (c: Clip) => { const [a, b] = rates(c); return (a + b) / 2; };
export const clipLen = (c: Clip) => (c.out - c.in) / clipSpeed(c);
export const clipEnd = (c: Clip) => c.start + clipLen(c);
export const clipRateAt = (c: Clip, t: number) => {
  const [a, b] = rates(c);
  const len = clipLen(c);
  return len > 0 ? a + (b - a) * Math.min(1, Math.max(0, (t - c.start) / len)) : a;
};
/** Integral of a linear rate curve; constant endpoint rate beyond either edge. */
function distance(c: Clip, dt: number) {
  const [a, b] = rates(c);
  const len = clipLen(c);
  if (dt <= 0) return dt * a;
  if (dt >= len) return c.out - c.in + (dt - len) * b;
  return dt * (a + (b - a) * dt / (2 * len));
}
export function clipSourceTime(c: Clip, t: number) {
  if (isFrozen(c)) return c.freezeFrame!;
  const d = distance(c, t - c.start);
  return isReversed(c) ? c.out - d : c.in + d;
}
/** Relative source -> absolute timeline time. Held frames map to their left edge. */
export function clipTimelineTime(c: Clip, src: number) {
  if (isFrozen(c)) return c.start;
  const d = isReversed(c) ? c.out - src : src - c.in;
  const [a, b] = rates(c);
  const span = c.out - c.in;
  const len = clipLen(c);
  if (d <= 0) return c.start + d / a;
  if (d >= span) return c.start + len + (d - span) / b;
  if (Math.abs(a - b) < 1e-9) return c.start + d / a;
  return c.start + (2 * d) / (a + Math.sqrt(Math.max(0, a * a + 2 * (b - a) * d / len)));
}
/** The exclusive right source boundary may have no decoded frame. */
export const clipFrameTime = (c: Clip, t: number) => isFrozen(c) ? c.freezeFrame! : Math.max(c.in, Math.min(c.out - 1e-6, clipSourceTime(c, t)));
/** Slice in timeline seconds, preserving the exact subcurve. */
export function sliceClip(c: Clip, start: number, end: number): Clip {
  if (isFrozen(c)) return { ...c, start, in: 0, out: end - start };
  const a = clipSourceTime(c, start), b = clipSourceTime(c, end);
  if (c.still && a < 0) return { ...c, start, in: 0, out: end - start };
  return {
    ...c, start, in: Math.max(0, Math.min(a, b)), out: Math.max(a, b),
    ...(hasRamp(c) ? { speedRamp: { start: clipRateAt(c, start), end: clipRateAt(c, end) } } : {}),
  };
}
