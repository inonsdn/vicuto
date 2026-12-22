import type { Clip, Doc, MediaItem, Range, TextStyle, Track, TrackId, TrackKind } from '../types';
import { DEFAULT_TEXT, mediaTrackKind } from '../types';
import { clampRate, clipSpeed, clipLen, clipEnd, clipSourceTime, clipTimelineTime, isFrozen, isReversed, hasRamp, sliceClip } from './retiming';
export { MIN_SPEED, MAX_SPEED, clipSpeed, clipLen, clipEnd, clipSourceTime, clipTimelineTime, clipRateAt, clipFrameTime, isFrozen, isReversed, hasRamp, sliceClip } from './retiming';

export const MIN_CLIP = 0.1;
export const MIN_TIMELINE = 10;
export const STILL_LEN = 5;

let counter = 0;
export const uid = (p: string) => `${p}${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Track operations are immutable, so they participate in the existing undo/redo history. */
export const getTrack = (doc: Doc, id: TrackId) => doc.tracks.find((t) => t.id === id);
export const isLocked = (doc: Doc, id: TrackId) => getTrack(doc, id)?.locked !== false;

export function addTrack(doc: Doc, kind: TrackKind): Doc {
  const label = kind[0].toUpperCase() + kind.slice(1);
  let n = 1;
  while (doc.tracks.some((t) => t.name === `${label} ${n}`)) n++;
  const track: Track = { id: uid('track-'), name: `${label} ${n}`, kind, muted: false, solo: false, hidden: false, locked: false };
  const index = doc.tracks.findIndex((t) => t.kind === kind);
  // Insert at the top of the same-kind tracks if any; otherwise use the natural text/video/audio grouping.
  const kinds: TrackKind[] = ['text', 'video', 'audio'];
  const below = doc.tracks.findIndex((t) => kinds.indexOf(t.kind) > kinds.indexOf(kind));
  const at = index >= 0 ? index : below >= 0 ? below : doc.tracks.length;
  const tracks = [...doc.tracks];
  tracks.splice(at, 0, track);
  return { ...doc, tracks };
}

export function updateTrack(doc: Doc, id: TrackId, patch: Partial<Pick<Track, 'name' | 'muted' | 'solo' | 'hidden' | 'locked'>>): Doc {
  const track = getTrack(doc, id);
  if (!track) return doc;
  const next = { ...track, ...patch, name: patch.name?.trim() || track.name };
  if (track.kind === 'text') next.muted = next.solo = false;
  if (track.kind === 'audio') next.hidden = false;
  if (Object.keys(next).every((key) => track[key as keyof Track] === next[key as keyof Track])) return doc;
  return { ...doc, tracks: doc.tracks.map((t) => t.id === id ? next : t) };
}

export function reorderTrack(doc: Doc, id: TrackId, dir: -1 | 1): Doc {
  const from = doc.tracks.findIndex((t) => t.id === id);
  const to = from + dir;
  if (from < 0 || to < 0 || to >= doc.tracks.length) return doc;
  const tracks = [...doc.tracks];
  [tracks[from], tracks[to]] = [tracks[to], tracks[from]];
  return { ...doc, tracks };
}

export function removeTrack(doc: Doc, id: TrackId): Doc {
  if (isLocked(doc, id)) return doc;
  return { ...doc, tracks: doc.tracks.filter((t) => t.id !== id), clips: doc.clips.filter((c) => c.track !== id) };
}

/** Visible clips in paint order (bottom first), shared by preview and export. */
export function visualClips(clips: Clip[], tracks: readonly Track[]): Clip[] {
  const order = new Map(tracks.map((t, i) => [t.id, i]));
  const visible = new Set(tracks.filter((t) => t.kind !== 'audio' && !t.hidden).map((t) => t.id));
  return clips.filter((c) => visible.has(c.track)).sort((a, b) => order.get(b.track)! - order.get(a.track)!);
}

/** Mute beats solo, and hide/lock do not change sound. */
export function audibleClips(clips: Clip[], tracks: readonly Track[]): Clip[] {
  const solo = tracks.some((t) => t.kind !== 'text' && t.solo);
  const audible = new Set(tracks.filter((t) => t.kind !== 'text' && !t.muted && (!solo || t.solo)).map((t) => t.id));
  return clips.filter((c) => !c.still && !c.muted && audible.has(c.track));
}

export function neededMediaIds(clips: Clip[], tracks: readonly Track[], media: MediaItem[]): Set<string> {
  const withAudio = new Set(media.filter((m) => m.hasAudio).map((m) => m.id));
  return new Set([
    ...visualClips(clips, tracks).filter((c) => !c.text).map((c) => c.mediaId),
    ...audibleClips(clips, tracks).filter((c) => withAudio.has(c.mediaId)).map((c) => c.mediaId),
  ]);
}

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
  const still = media.kind === 'image';
  return { id: uid('c'), mediaId: media.id, track, start, in: 0, out: still ? STILL_LEN : media.duration, volumeDb: 0, muted: false, ...(still ? { still: true as const } : {}) };
}

/** Picks the track a media item goes to when added with "+". */
export function defaultTrack(doc: Doc, kind: TrackKind): TrackId {
  const candidates = doc.tracks.filter((t) => t.kind === kind && !t.locked);
  const first = candidates[0];
  if (!first) throw new Error(`Add or unlock a ${kind} track first.`);
  if (kind !== 'audio') return candidates[candidates.length - 1].id;
  return candidates.reduce((a, b) => trackEnd(doc.clips, a.id) <= trackEnd(doc.clips, b.id) ? a : b, first).id;
}

export function addClip(doc: Doc, media: MediaItem, track?: TrackId, at?: number): { doc: Doc; id: string } {
  const kind = mediaTrackKind(media.kind);
  const t = track ?? defaultTrack(doc, kind);
  if (getTrack(doc, t)?.kind !== kind) throw new Error(`Cannot put ${media.kind} on that track.`);
  if (isLocked(doc, t)) throw new Error('Unlock the track first.');
  const desired = at ?? trackEnd(doc.clips, t);
  const clip = makeClip(media, t, 0);
  clip.start = freeSlot(doc.clips, t, clipLen(clip), Math.max(0, desired));
  return { doc: normalize({ ...doc, clips: [...doc.clips, clip] }), id: clip.id };
}

/** Pastes a copy of `src` near `at` on its track (or `track`). */
export function pasteClip(doc: Doc, src: Clip, at: number, track?: TrackId, sourceKind?: TrackKind): { doc: Doc; id: string } {
  const kind = sourceKind ?? getTrack(doc, src.track)?.kind ?? (src.text ? 'text' : undefined);
  if (!kind) throw new Error('The copied track is no longer available.');
  const sameKind = (id: TrackId) => getTrack(doc, id)?.kind === kind && !isLocked(doc, id);
  const t = track && sameKind(track) ? track : sameKind(src.track) ? src.track : defaultTrack(doc, kind);
  const clip: Clip = { ...src, id: uid('c'), track: t };
  clip.start = freeSlot(doc.clips, t, clipLen(src), Math.max(0, at));
  return { doc: normalize({ ...doc, clips: [...doc.clips, clip] }), id: clip.id };
}

const replace = (doc: Doc, c: Clip): Doc => normalize({ ...doc, clips: doc.clips.map((x) => (x.id === c.id ? c : x)) });

export function moveClip(doc: Doc, id: string, track: TrackId, desiredStart: number): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!c || isLocked(doc, c.track)) return doc;
  const target = getTrack(doc, track);
  const t = target?.kind === getTrack(doc, c.track)?.kind ? track : c.track;
  if (isLocked(doc, t)) return doc;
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
export function trimStart(doc: Doc, id: string, newStart: number, mediaDuration?: number): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!c || isLocked(doc, c.track)) return doc;
  const { prevEnd } = neighbours(doc, c);
  const sourceStart = c.still || isFrozen(c) ? 0 : hasRamp(c) ? c.start : clipTimelineTime(c, isReversed(c) ? (mediaDuration ?? c.out) : 0);
  const lo = Math.max(prevEnd, sourceStart, 0);
  const hi = clipEnd(c) - Math.min(MIN_CLIP, clipLen(c));
  const start = Math.min(Math.max(newStart, lo), hi);
  if (Math.abs(start - c.start) < 1e-9) return doc;
  return replace(doc, sliceClip(c, start, clipEnd(c)));
}

/** Moves the clip's right edge (trims or extends the end). */
export function trimEnd(doc: Doc, id: string, newEnd: number, mediaDuration: number): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!c || isLocked(doc, c.track)) return doc;
  const { nextStart } = neighbours(doc, c);
  const lo = c.start + Math.min(MIN_CLIP, clipLen(c));
  const sourceEnd = c.still || isFrozen(c) ? Infinity : hasRamp(c) ? clipEnd(c) : clipTimelineTime(c, isReversed(c) ? 0 : mediaDuration);
  const hi = Math.min(nextStart, sourceEnd);
  const end = Math.min(Math.max(newEnd, lo), hi);
  if (Math.abs(end - clipEnd(c)) < 1e-9) return doc;
  return replace(doc, sliceClip(c, c.start, end));
}

export function splitClip(doc: Doc, id: string, t: number): { doc: Doc; rightId: string | null } {
  const c = doc.clips.find((x) => x.id === id);
  if (!c || isLocked(doc, c.track) || t < c.start + MIN_CLIP - 1e-9 || t > clipEnd(c) - MIN_CLIP + 1e-9) return { doc, rightId: null };
  const left = sliceClip(c, c.start, t);
  const right = { ...sliceClip(c, t, clipEnd(c)), id: uid('c') };
  const clips = doc.clips.flatMap((x) => (x.id === id ? [left, right] : [x]));
  return { doc: { ...doc, clips }, rightId: right.id };
}

/** Keeps clips inside a source that became shorter (e.g. relinked to another file). */
export function clampToSource(doc: Doc, mediaId: string, duration: number): Doc {
  let changed = false;
  const clips = doc.clips.flatMap((c) => {
    if (c.mediaId !== mediaId || c.still) return [c];
    if (isFrozen(c)) {
      if (c.freezeFrame! < duration) return [c];
      changed = true;
      return duration > 0 ? [{ ...c, freezeFrame: Math.max(0, duration - 1e-6) }] : [];
    }
    if (c.out <= duration + 1e-6) return [c];
    changed = true;
    if (c.in >= duration - Math.min(MIN_CLIP, clipLen(c)) * clipSpeed(c)) return [];
    const boundary = clipTimelineTime(c, duration);
    const trimmed = isReversed(c) ? { ...sliceClip(c, boundary, clipEnd(c)), start: c.start } : sliceClip(c, c.start, boundary);
    return [trimmed];
  });
  return changed ? { ...doc, clips } : doc;
}

export function removeClip(doc: Doc, id: string): Doc {
  const c = doc.clips.find((x) => x.id === id);
  return !c || isLocked(doc, c.track) ? doc : { ...doc, clips: doc.clips.filter((c) => c.id !== id) };
}

/** Changes playback rate without altering source points or the clip's left edge.
 * Slowing down only pushes later clips forward where required to prevent same-track overlaps.
 * Speeding up leaves the gap, just like trimming.
 */
const canRetime = (doc: Doc, c: Clip | undefined): c is Clip => !!c && !c.text && !c.still && !isFrozen(c) && !isLocked(doc, c.track);
export function setClipSpeed(doc: Doc, id: string, requested: number): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!canRetime(doc, c) || !Number.isFinite(requested)) return doc;
  const speed = Math.round(clampRate(requested) * 100) / 100;
  if (!hasRamp(c) && Math.abs(speed - clipSpeed(c)) < 1e-9) return doc;
  return replaceRetimed(doc, c, { ...c, speed, speedRamp: undefined });
}

export function setSpeedRamp(doc: Doc, id: string, start: number, end: number): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!canRetime(doc, c) || !Number.isFinite(start) || !Number.isFinite(end)) return doc;
  start = Math.round(clampRate(start) * 100) / 100;
  end = Math.round(clampRate(end) * 100) / 100;
  if (start === end) return setClipSpeed(doc, id, start);
  if (c.speedRamp?.start === start && c.speedRamp?.end === end) return doc;
  return replaceRetimed(doc, c, { ...c, speed: undefined, speedRamp: { start, end } });
}

export function toggleReverse(doc: Doc, id: string): Doc {
  const c = doc.clips.find((x) => x.id === id);
  return canRetime(doc, c) ? replace(doc, { ...c, reverse: !isReversed(c) }) : doc;
}

/** Insert a silent held frame at the playhead and push later clips on the same track right. */
export function insertFreezeFrame(doc: Doc, id: string, t: number, duration = 2): { doc: Doc; id: string | null } {
  const c = doc.clips.find((x) => x.id === id);
  if (!canRetime(doc, c) || getTrack(doc, c.track)?.kind !== 'video' || t < c.start || t >= clipEnd(c) || !Number.isFinite(duration) || duration < MIN_CLIP) return { doc, id: null };
  const frame = Math.min(c.out - 1e-6, Math.max(c.in, clipSourceTime(c, t)));
  const still: Clip = { ...c, id: uid('c'), start: t, in: 0, out: duration, speed: undefined, speedRamp: undefined, reverse: false, freezeFrame: frame, muted: true };
  const clips = doc.clips.flatMap((item): Clip[] => {
    if (item.id === c.id) {
      const result: Clip[] = [];
      if (t > c.start + 1e-9) result.push(sliceClip(c, c.start, t));
      result.push(still);
      result.push({ ...sliceClip(c, t, clipEnd(c)), id: t > c.start + 1e-9 ? uid('c') : c.id, start: t + duration });
      return result;
    }
    return item.track === c.track && item.start >= clipEnd(c) - 1e-9 ? [{ ...item, start: item.start + duration }] : [item];
  });
  return { doc: normalize({ ...doc, clips }), id: still.id };
}

function replaceRetimed(doc: Doc, c: Clip, edited: Clip): Doc {
  const id = c.id;
  const changed = new Map<string, Clip>([[id, edited]]);
  let end = clipEnd(edited);
  for (const next of trackClips(doc.clips, c.track, id)) {
    if (next.start < c.start) continue;
    const start = Math.max(end, next.start);
    if (start > next.start + 1e-9) changed.set(next.id, { ...next, start });
    end = start + clipLen(next);
  }
  return normalize({ ...doc, clips: doc.clips.map((item) => changed.get(item.id) ?? item) });
}

export function updateClip(doc: Doc, id: string, patch: Partial<Pick<Clip, 'volumeDb' | 'muted' | 'tf'>>): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!c || isLocked(doc, c.track)) return doc;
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

/** The highest visible video clip at t. */
export function topVideoAt(doc: Doc, t: number): Clip | null {
  return clipsAt(visualClips(doc.clips, doc.tracks), t).filter((c) => getTrack(doc, c.track)?.kind === 'video').at(-1) ?? null;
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
    if (isLocked(doc, c.track) || !tracks.includes(c.track) || e <= lo + 1e-9 || s >= hi - 1e-9) return [c];
    changed = true;
    const out: Clip[] = [];
    if (lo - s >= CRUMB) out.push(sliceClip(c, s, lo));
    if (e - hi >= CRUMB) out.push({ ...sliceClip(c, hi, e), id: out.length ? uid('c') : c.id });
    return out;
  });
  return changed ? { ...doc, clips } : doc;
}

/** Tracks between two tracks (inclusive), in timeline order. */
export function tracksBetween(t1: TrackId, t2: TrackId, order: readonly TrackId[]): TrackId[] {
  const i = order.indexOf(t1);
  const j = order.indexOf(t2);
  if (i < 0 || j < 0) return [];
  return order.slice(Math.min(i, j), Math.max(i, j) + 1);
}

/** Text clips have no source file; their "source" starts far in so they can be extended to the left too. */
export const TEXT_IN = 3600;
export const TEXT_LEN = 5;
export const isText = (c: Clip) => !!c.text;

/** Adds text on the lowest unlocked text track with room at the playhead. */
export function addText(doc: Doc, at: number, style?: Partial<TextStyle>): { doc: Doc; id: string } {
  const start = Math.max(0, at);
  const free = (t: TrackId) => trackClips(doc.clips, t).every((o) => clipEnd(o) <= start + 1e-9 || o.start >= start + TEXT_LEN - 1e-9);
  const candidates = doc.tracks.filter((t) => t.kind === 'text' && !t.locked).reverse();
  const track = candidates.find((t) => free(t.id))?.id ?? defaultTrack(doc, 'text');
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
  if (!c || !c.text || isLocked(doc, c.track)) return doc;
  const text = { ...c.text, ...patch };
  if ((Object.keys(patch) as (keyof TextStyle)[]).every((k) => c.text![k] === text[k])) return doc;
  return replace(doc, { ...c, text });
}
