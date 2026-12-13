import type { Clip, Doc, MediaItem, Range, TextStyle, TrackId } from '../types';
import { DEFAULT_TEXT, trackKind } from '../types';

export const MIN_CLIP = 0.1;
export const MIN_TIMELINE = 10;

let counter = 0;
export const uid = (p: string) => `${p}${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const clipLen = (c: Clip) => c.out - c.in;
export const clipEnd = (c: Clip) => c.start + clipLen(c);

export function contentEnd(clips: Clip[]): number {
  let e = 0;
  for (const c of clips) e = Math.max(e, clipEnd(c));
  return e;
}

/** Real length of the timeline: never shorter than its content. */
/** Content end rounded up to whole seconds, ignoring overhangs under 0.1 s (e.g. audio padding). */
export function roundedEnd(clips: Clip[]): number {
  return Math.ceil(contentEnd(clips) - 0.1);
}

export function timelineLength(doc: Doc): number {
  return Math.max(doc.length, roundedEnd(doc.clips), MIN_TIMELINE);
}

/** Grows the stored length when clips run past it (auto-grow). */
export function normalize(doc: Doc): Doc {
  const length = timelineLength(doc);
  return length === doc.length ? doc : { ...doc, length };
}

export function setLength(doc: Doc, length: number): Doc {
  const min = Math.max(MIN_TIMELINE, roundedEnd(doc.clips));
  const next = Math.max(min, Math.round(length));
  let range = doc.range;
  if (range && range.a >= next) range = null;
  else if (range && range.b > next) range = { a: range.a, b: next };
  if (next === doc.length && range === doc.range) return doc;
  return { ...doc, length: next, range };
}

export function trackClips(clips: Clip[], track: TrackId, excludeId?: string): Clip[] {
  return clips.filter((c) => c.track === track && c.id !== excludeId).sort((a, b) => a.start - b.start);
}

export function trackEnd(clips: Clip[], track: TrackId): number {
  return contentEnd(trackClips(clips, track));
}

/**
 * Finds the start position closest to `desired` where a clip of length `len`
 * fits on `track` without overlapping other clips.
 */
export function freeSlot(clips: Clip[], track: TrackId, len: number, desired: number, excludeId?: string): number {
  const others = trackClips(clips, track, excludeId);
  const gaps: [number, number][] = [];
  let cursor = 0;
  for (const o of others) {
    if (o.start > cursor) gaps.push([cursor, o.start]);
    cursor = Math.max(cursor, clipEnd(o));
  }
  gaps.push([cursor, Infinity]);
  let best = Infinity;
  let bestDist = Infinity;
  const eps = 1e-9;
  for (const [g0, g1] of gaps) {
    if (g1 - g0 + eps < len) continue;
    const s = Math.min(Math.max(desired, g0), g1 - len);
    const d = Math.abs(s - desired);
    if (d < bestDist) {
      bestDist = d;
      best = s;
    }
  }
  return Math.max(0, best);
}

export function makeClip(media: MediaItem, track: TrackId, start: number): Clip {
  return { id: uid('c'), mediaId: media.id, track, start, in: 0, out: media.duration, volumeDb: 0, muted: false };
}

/** Picks the track a media item goes to when added with "+". */
export function defaultTrack(clips: Clip[], media: MediaItem): TrackId {
  if (media.kind === 'video') return 'V1';
  return trackEnd(clips, 'A1') <= trackEnd(clips, 'A2') ? 'A1' : 'A2';
}

export function addClip(doc: Doc, media: MediaItem, track?: TrackId, at?: number): { doc: Doc; id: string } {
  const t = track ?? defaultTrack(doc.clips, media);
  if (trackKind(t) !== media.kind) throw new Error(`Cannot put ${media.kind} on ${t}`);
  const len = media.duration;
  const desired = at ?? trackEnd(doc.clips, t);
  const clip = makeClip(media, t, 0);
  clip.start = freeSlot(doc.clips, t, len, Math.max(0, desired));
  return { doc: normalize({ ...doc, clips: [...doc.clips, clip] }), id: clip.id };
}

/** Pastes a copy of `src` near `at` on its track (or `track`). */
export function pasteClip(doc: Doc, src: Clip, at: number, track?: TrackId): { doc: Doc; id: string } {
  const t = track && trackKind(track) === trackKind(src.track) ? track : src.track;
  const clip: Clip = { ...src, id: uid('c'), track: t };
  clip.start = freeSlot(doc.clips, t, clipLen(src), Math.max(0, at));
  return { doc: normalize({ ...doc, clips: [...doc.clips, clip] }), id: clip.id };
}

const replace = (doc: Doc, c: Clip): Doc => normalize({ ...doc, clips: doc.clips.map((x) => (x.id === c.id ? c : x)) });

export function moveClip(doc: Doc, id: string, track: TrackId, desiredStart: number): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!c) return doc;
  const t = trackKind(track) === trackKind(c.track) ? track : c.track;
  const start = freeSlot(doc.clips, t, clipLen(c), Math.max(0, desiredStart), id);
  if (start === c.start && t === c.track) return doc;
  return replace(doc, { ...c, track: t, start });
}

function neighbours(doc: Doc, c: Clip) {
  const others = trackClips(doc.clips, c.track, c.id);
  let prevEnd = 0;
  let nextStart = Infinity;
  for (const o of others) {
    if (clipEnd(o) <= c.start + 1e-9) prevEnd = Math.max(prevEnd, clipEnd(o));
    else if (o.start >= clipEnd(c) - 1e-9) nextStart = Math.min(nextStart, o.start);
  }
  return { prevEnd, nextStart };
}

/** Moves the clip's left edge to `newStart` (trims or extends the start, end stays put). */
export function trimStart(doc: Doc, id: string, newStart: number): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!c) return doc;
  const { prevEnd } = neighbours(doc, c);
  const lo = Math.max(prevEnd, c.start - c.in, 0);
  const hi = clipEnd(c) - MIN_CLIP;
  const s = Math.min(Math.max(newStart, lo), hi);
  const delta = s - c.start;
  if (Math.abs(delta) < 1e-9) return doc;
  return replace(doc, { ...c, start: s, in: c.in + delta });
}

/** Moves the clip's right edge to `newEnd` (trims or extends the end). */
export function trimEnd(doc: Doc, id: string, newEnd: number, mediaDuration: number): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!c) return doc;
  const { nextStart } = neighbours(doc, c);
  const lo = c.start + MIN_CLIP;
  const hi = Math.min(nextStart, c.start + (mediaDuration - c.in));
  const e = Math.min(Math.max(newEnd, lo), hi);
  const out = c.in + (e - c.start);
  if (Math.abs(out - c.out) < 1e-9) return doc;
  return replace(doc, { ...c, out });
}

export function splitClip(doc: Doc, id: string, t: number): { doc: Doc; rightId: string | null } {
  const c = doc.clips.find((x) => x.id === id);
  if (!c || t < c.start + MIN_CLIP - 1e-9 || t > clipEnd(c) - MIN_CLIP + 1e-9) return { doc, rightId: null };
  const cut = c.in + (t - c.start);
  const left: Clip = { ...c, out: cut };
  const right: Clip = { ...c, id: uid('c'), start: t, in: cut };
  const clips = doc.clips.flatMap((x) => (x.id === id ? [left, right] : [x]));
  return { doc: { ...doc, clips }, rightId: right.id };
}

/** Keeps clips inside a source that became shorter (e.g. relinked to another file). */
export function clampToSource(doc: Doc, mediaId: string, duration: number): Doc {
  let changed = false;
  const clips = doc.clips.flatMap((c) => {
    if (c.mediaId !== mediaId || c.out <= duration + 1e-6) return [c];
    changed = true;
    if (c.in >= duration - MIN_CLIP) return [];
    return [{ ...c, out: duration }];
  });
  return changed ? { ...doc, clips } : doc;
}

export function removeClip(doc: Doc, id: string): Doc {
  return { ...doc, clips: doc.clips.filter((c) => c.id !== id) };
}

export function updateClip(doc: Doc, id: string, patch: Partial<Pick<Clip, 'volumeDb' | 'muted' | 'tf'>>): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!c) return doc;
  if (Object.entries(patch).every(([k, v]) => c[k as keyof Clip] === v)) return doc;
  return replace(doc, { ...c, ...patch });
}

export function makeRange(a: number, b: number, length: number): Range | null {
  let lo = Math.max(0, Math.min(a, b));
  let hi = Math.min(length, Math.max(a, b));
  if (hi - lo < MIN_CLIP) return null;
  lo = Math.round(lo * 100) / 100;
  hi = Math.round(hi * 100) / 100;
  return { a: lo, b: hi };
}

/** Clips that are on screen / audible at time t. */
export function clipsAt(clips: Clip[], t: number): Clip[] {
  return clips.filter((c) => c.start <= t + 1e-9 && t < clipEnd(c) - 1e-9);
}

/** The visible video clip at t: Video 2 wins over Video 1. */
export function topVideoAt(clips: Clip[], t: number): Clip | null {
  const at = clipsAt(clips, t);
  return at.find((c) => c.track === 'V2') ?? at.find((c) => c.track === 'V1') ?? null;
}

export function snapPoints(clips: Clip[], excludeId: string | null, playhead: number, range: Range | null): number[] {
  const pts = [0, playhead];
  for (const c of clips) {
    if (c.id === excludeId) continue;
    pts.push(c.start, clipEnd(c));
  }
  if (range) pts.push(range.a, range.b);
  return pts;
}

/** Returns the snapped value of t, or t if no point is within `threshold`. */
export function snap(t: number, points: number[], threshold: number): number {
  let best = t;
  let bestD = threshold;
  for (const p of points) {
    const d = Math.abs(p - t);
    if (d <= bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

/** Snaps a moving clip by its start or its end, whichever is closer to a point. */
export function snapMove(start: number, len: number, points: number[], threshold: number): number {
  const s1 = snap(start, points, threshold);
  const e1 = snap(start + len, points, threshold);
  const d1 = Math.abs(s1 - start);
  const d2 = Math.abs(e1 - (start + len));
  if (s1 !== start && (e1 === start + len || d1 <= d2)) return s1;
  if (e1 !== start + len) return e1 - len;
  return start;
}

/** How many clips use each media item. */
export function usage(clips: Clip[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const c of clips) m.set(c.mediaId, (m.get(c.mediaId) ?? 0) + 1);
  return m;
}

/** A part of the timeline picked with the Range tool: time a..b on some tracks. */
export interface Cut {
  a: number;
  b: number;
  tracks: TrackId[];
}

const CRUMB = 0.02; // pieces shorter than this are dropped

/**
 * Takes [a, b) out of every clip on `tracks`, leaving an empty (transparent) gap.
 * Clips are trimmed, removed or split in two; nothing else moves.
 */
export function removeRange(doc: Doc, tracks: TrackId[], a: number, b: number): Doc {
  const lo = Math.max(0, Math.min(a, b));
  const hi = Math.max(a, b);
  if (hi - lo < 1e-6 || !tracks.length) return doc;
  let changed = false;
  const clips = doc.clips.flatMap((c): Clip[] => {
    const s = c.start;
    const e = clipEnd(c);
    if (!tracks.includes(c.track) || e <= lo + 1e-9 || s >= hi - 1e-9) return [c];
    changed = true;
    const out: Clip[] = [];
    if (lo - s >= CRUMB) out.push({ ...c, out: c.in + (lo - s) });
    if (e - hi >= CRUMB) out.push({ ...c, id: out.length ? uid('c') : c.id, start: hi, in: c.in + (hi - s) });
    return out;
  });
  return changed ? { ...doc, clips } : doc;
}

/** Tracks between two tracks (inclusive), in timeline order. */
export function tracksBetween(t1: TrackId, t2: TrackId, order: readonly TrackId[]): TrackId[] {
  const i = order.indexOf(t1);
  const j = order.indexOf(t2);
  return order.slice(Math.min(i, j), Math.max(i, j) + 1);
}

/** Text clips have no source file; their "source" starts far in so they can be extended to the left too. */
export const TEXT_IN = 3600;
export const TEXT_LEN = 5;
export const isText = (c: Clip) => c.track[0] === 'T';

/** Adds a text clip at `at` on Text 1 (or Text 2 if Text 1 is busy there). */
export function addText(doc: Doc, at: number, style?: Partial<TextStyle>): { doc: Doc; id: string } {
  const start = Math.max(0, at);
  const free = (t: TrackId) => trackClips(doc.clips, t).every((o) => clipEnd(o) <= start + 1e-9 || o.start >= start + TEXT_LEN - 1e-9);
  const track: TrackId = free('T1') ? 'T1' : free('T2') ? 'T2' : 'T1';
  const clip: Clip = {
    id: uid('c'),
    mediaId: '',
    track,
    start: 0,
    in: TEXT_IN,
    out: TEXT_IN + TEXT_LEN,
    volumeDb: 0,
    muted: false,
    text: { ...DEFAULT_TEXT, ...style },
  };
  clip.start = freeSlot(doc.clips, track, TEXT_LEN, start);
  return { doc: normalize({ ...doc, clips: [...doc.clips, clip] }), id: clip.id };
}

export function updateText(doc: Doc, id: string, patch: Partial<TextStyle>): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!c || !c.text) return doc;
  const text = { ...c.text, ...patch };
  if ((Object.keys(patch) as (keyof TextStyle)[]).every((k) => c.text![k] === text[k])) return doc;
  return replace(doc, { ...c, text });
}
