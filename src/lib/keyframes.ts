import type { Clip, Doc, Keyframe, KeyframeEase, TextStyle, TextTransform, Transform } from '../types';
import { DEFAULT_TEXT } from '../types';
import { isDefaultTf, tfOf } from '../engine/compose';
import { clipEnd, clipLen, isLocked, updateClip, updateText } from './timeline';

const EPS = 0.0005;
const clamp01 = (u: number) => Math.max(0, Math.min(1, u));
const rounded = (n: number) => Math.round(n * 1000) / 1000;
const sameTime = (a: number, b: number) => Math.abs(a - b) < EPS;

/** Source-time coordinates survive splitting, moving, trimming, and constant speed changes. */
export function keyTimeAt(c: Clip, timelineTime: number) {
  const progress = clamp01((timelineTime - c.start) / Math.max(1e-9, clipLen(c)));
  return rounded(c.in + progress * (c.out - c.in));
}

export function timelineTimeAtKey(c: Clip, sourceTime: number) {
  return c.start + ((sourceTime - c.in) / Math.max(1e-9, c.out - c.in)) * clipLen(c);
}

export const textTransformOf = (s?: Partial<TextStyle>): TextTransform => {
  const t = { ...DEFAULT_TEXT, ...s };
  return { x: t.x, y: t.y, opacity: t.opacity };
};

export function easeProgress(u: number, ease: KeyframeEase): number {
  const t = clamp01(u);
  if (ease === 'ease-in') return t * t;
  if (ease === 'ease-out') return 1 - (1 - t) ** 2;
  if (ease === 'ease-in-out') return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2;
  return t;
}

/** Interpolate numeric properties; hold the first/last value outside the key span. */
export function sampleKeys<T extends Transform | TextTransform>(keys: readonly Keyframe<T>[] | undefined, time: number, fallback: T): T {
  if (!keys?.length) return fallback;
  if (time <= keys[0].time) return keys[0].value;
  const last = keys[keys.length - 1];
  if (time >= last.time) return last.value;
  const right = keys.findIndex((key) => key.time >= time);
  const a = keys[right - 1], b = keys[right];
  const u = easeProgress((time - a.time) / Math.max(1e-9, b.time - a.time), a.ease);
  const out = { ...a.value };
  for (const key of Object.keys(a.value) as (keyof T)[]) {
    const lo = Number(a.value[key]), hi = Number(b.value[key]);
    out[key] = (lo + (hi - lo) * u) as T[keyof T];
  }
  return out;
}

/** Shared transform/text sampling for preview, export, and preview hit testing. */
export const transformAt = (c: Clip, t: number): Transform =>
  sampleKeys(c.tfKeys, keyTimeAt(c, t), tfOf(c.tf));
export const textAt = (c: Clip, t: number): TextStyle =>
  ({ ...DEFAULT_TEXT, ...c.text, ...sampleKeys(c.textKeys, keyTimeAt(c, t), textTransformOf(c.text)) });

const keysOf = (c: Clip): readonly Keyframe<Transform | TextTransform>[] =>
  c.text ? c.textKeys ?? [] : c.tfKeys ?? [];

export const hasKeyframes = (c: Clip) => keysOf(c).length > 0;
export const visibleKeyTimes = (c: Clip): number[] => keysOf(c)
  .filter((k) => k.time >= c.in - EPS && k.time <= c.out + EPS)
  .map((k) => timelineTimeAtKey(c, k.time));
export const keyAt = (c: Clip, t: number) => keysOf(c).find((k) => sameTime(k.time, keyTimeAt(c, t)));
export const canKeyframeAt = (c: Clip, t: number) => t >= c.start - EPS && t <= clipEnd(c) + EPS;

function upsert<T>(keys: readonly Keyframe<T>[] | undefined, time: number, value: T, ease?: KeyframeEase): Keyframe<T>[] {
  const current = (keys ?? []).find((k) => sameTime(k.time, time));
  const next = { time, value, ease: ease ?? current?.ease ?? 'linear' };
  return [...(keys ?? []).filter((k) => !sameTime(k.time, time)), next].sort((a, b) => a.time - b.time);
}

function replace(doc: Doc, clip: Clip): Doc {
  return { ...doc, clips: doc.clips.map((c) => c.id === clip.id ? clip : c) };
}

export function toggleKeyframe(doc: Doc, id: string, t: number): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!c || isLocked(doc, c.track) || !canKeyframeAt(c, t)) return doc;
  const time = keyTimeAt(c, t);
  if (c.text) {
    const value = textTransformOf(textAt(c, t));
    const found = keyAt(c, t);
    const keys = found ? (c.textKeys ?? []).filter((k) => !sameTime(k.time, time)) : upsert(c.textKeys, time, value);
    return replace(doc, { ...c, text: !keys.length ? { ...c.text, ...value } : c.text, textKeys: keys.length ? keys : undefined });
  }
  const value = transformAt(c, t);
  const found = keyAt(c, t);
  const keys = found ? (c.tfKeys ?? []).filter((k) => !sameTime(k.time, time)) : upsert(c.tfKeys, time, value);
  return replace(doc, { ...c, tf: !keys.length ? value : c.tf, tfKeys: keys.length ? keys : undefined });
}

export function setKeyframeEase(doc: Doc, id: string, t: number, ease: KeyframeEase): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!c || isLocked(doc, c.track) || !canKeyframeAt(c, t)) return doc;
  const current = keyAt(c, t);
  if (!current || current.ease === ease) return doc;
  const time = keyTimeAt(c, t);
  return c.text
    ? replace(doc, { ...c, textKeys: upsert(c.textKeys, time, textTransformOf(textAt(c, t)), ease) })
    : replace(doc, { ...c, tfKeys: upsert(c.tfKeys, time, transformAt(c, t), ease) });
}

/** Inspector or on-canvas editing. When animation is present, edits add/update a key. */
export function updateTransformAt(doc: Doc, id: string, t: number, patch: Partial<Transform> | null): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!c || c.text || isLocked(doc, c.track)) return doc;
  const current = transformAt(c, t);
  const value = patch ? { ...current, ...patch } : tfOf(undefined);
  if ((Object.keys(value) as (keyof Transform)[]).every((k) => current[k] === value[k])) return doc;
  if (c.tfKeys?.length) return replace(doc, { ...c, tfKeys: upsert(c.tfKeys, keyTimeAt(c, t), value) });
  return updateClip(doc, id, { tf: isDefaultTf(value) ? undefined : value });
}

export function updateTextAt(doc: Doc, id: string, t: number, patch: Partial<TextStyle>): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!c?.text || isLocked(doc, c.track)) return doc;
  if (!c.textKeys?.length) return updateText(doc, id, patch);
  const { x, y, opacity, ...staticPatch } = patch;
  const next = updateText(doc, id, staticPatch);
  const updated = next.clips.find((clip) => clip.id === id)!;
  const current = textTransformOf(textAt(c, t));
  const value = { x: x ?? current.x, y: y ?? current.y, opacity: opacity ?? current.opacity };
  if (value.x === current.x && value.y === current.y && value.opacity === current.opacity) return next;
  return replace(next, { ...updated, textKeys: upsert(c.textKeys, keyTimeAt(c, t), value) });
}
