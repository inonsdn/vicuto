import type { Clip, Doc, Transition, TransitionKind } from '../types';
import { clipEnd, clipLen, clipSpeed } from './timeline';

export const TRANSITION_LABELS: Record<TransitionKind, string> = {
  dissolve: 'Cross-dissolve', 'dip-black': 'Dip to black', 'dip-white': 'Dip to white',
  'wipe-left': 'Wipe left', 'wipe-right': 'Wipe right', 'wipe-up': 'Wipe up', 'wipe-down': 'Wipe down',
  slide: 'Slide', zoom: 'Zoom',
};
export const MIN_TRANSITION = 0.05;
export interface CutPair { left: Clip; right: Clip; maxDuration: number; cut: number }
export interface TransitionWindow extends CutPair { transition: Transition; start: number; end: number }

export function adjacentCut(clips: readonly Clip[], leftId: string, rightId: string): CutPair | null {
  const left = clips.find(c => c.id === leftId);
  const right = clips.find(c => c.id === rightId);
  if (!left || !right || left.id === right.id || left.track !== right.track ||
      Math.abs(clipEnd(left) - right.start) > 1e-6) return null;
  const maxDuration = Math.min(10, clipLen(left), clipLen(right));
  return maxDuration >= MIN_TRANSITION ? { left, right, maxDuration, cut: right.start } : null;
}
export function adjacentTo(clips: readonly Clip[], selected: string): CutPair | null {
  const c = clips.find(x => x.id === selected);
  if (!c) return null;
  const following = clips.find(x => x.track === c.track && x.id !== c.id && Math.abs(clipEnd(c) - x.start) <= 1e-6);
  if (following) return adjacentCut(clips, c.id, following.id);
  const preceding = clips.find(x => x.track === c.track && x.id !== c.id && Math.abs(clipEnd(x) - c.start) <= 1e-6);
  return preceding ? adjacentCut(clips, preceding.id, c.id) : null;
}

export function transitionWindows(clips: readonly Clip[], transitions?: readonly Transition[]): TransitionWindow[] {
  const seen = new Set<string>();
  const windows: TransitionWindow[] = [];
  for (const tr of Array.isArray(transitions) ? transitions : []) {
    if (!tr || !Object.hasOwn(TRANSITION_LABELS, tr.kind) || !Number.isFinite(tr.duration)) continue;
    const pair = adjacentCut(clips, tr.leftId, tr.rightId);
    if (!pair || seen.has(pair.left.id) || tr.duration < MIN_TRANSITION) continue;
    seen.add(pair.left.id);
    const duration = Math.min(tr.duration, pair.maxDuration);
    windows.push({ ...pair, transition: { ...tr, duration }, start: pair.cut - duration / 2, end: pair.cut + duration / 2 });
  }
  return windows;
}
export function normalizeTransitions(doc: Doc): Doc {
  if (doc.transitions === undefined) return doc;
  const transitions = transitionWindows(doc.clips, doc.transitions)
    .filter(w => doc.tracks.find(t => t.id === w.left.track)?.kind !== 'audio' || w.transition.kind === 'dissolve')
    .map(w => w.transition);
  if (Array.isArray(doc.transitions) && transitions.length === doc.transitions.length &&
      transitions.every((t,i) => t.leftId === doc.transitions![i].leftId && t.rightId === doc.transitions![i].rightId && t.kind === doc.transitions![i].kind && t.duration === doc.transitions![i].duration)) return doc;
  return { ...doc, transitions };
}
export function setTransition(doc: Doc, pair: CutPair, kind: TransitionKind | null, duration: number): Doc {
  const track = doc.tracks.find(t => t.id === pair.left.track);
  if (!track || track.locked || (track.kind === 'audio' && kind && kind !== 'dissolve') || !Number.isFinite(duration)) return doc;
  const transitions = (doc.transitions ?? []).filter(t => t.leftId !== pair.left.id);
  if (kind) transitions.push({ leftId: pair.left.id, rightId: pair.right.id, kind, duration: Math.max(MIN_TRANSITION, Math.min(duration, pair.maxDuration)) });
  return normalizeTransitions({ ...doc, transitions });
}
const clamp = (x: number) => Math.max(0, Math.min(1, x));
export const progressAt = (w: TransitionWindow, t: number) => clamp((t - w.start) / (w.end - w.start));

export function clipExtent(c: Clip, windows: readonly TransitionWindow[]): [number, number] {
  return [windows.find(w => w.right.id === c.id)?.start ?? c.start,
    windows.find(w => w.left.id === c.id)?.end ?? clipEnd(c)];
}
export function intersectsRange(c: Clip, windows: readonly TransitionWindow[], start: number, end: number) {
  const [a,b] = clipExtent(c, windows);
  return a < end && b > start;
}
export function activeAt(c: Clip, windows: readonly TransitionWindow[], t: number) {
  const [a,b] = clipExtent(c, windows);
  return a <= t + 1e-9 && t < b - 1e-9;
}
export interface ClipPiece { start: number; end: number; virtualStart: number; virtualEnd: number; gainStart: number; gainEnd: number }
export function clipPieces(c: Clip, windows: readonly TransitionWindow[], mediaDuration = c.out): ClipPiece[] {
  const incoming = windows.find(w => w.right.id === c.id);
  const outgoing = windows.find(w => w.left.id === c.id);
  const pieces: ClipPiece[] = [];
  // Source handles are used when possible. If unavailable use a continuous, slower
  // edge sample instead of a repeated/frozen frame or a silent half-transition.
  if (incoming) pieces.push({ start: incoming.start, end: incoming.end,
    virtualStart: c.start - Math.min(c.in / clipSpeed(c), c.start - incoming.start),
    virtualEnd: incoming.end, gainStart: 0, gainEnd: 1 });
  const a = incoming?.end ?? c.start;
  const b = outgoing?.start ?? clipEnd(c);
  if (b > a) pieces.push({ start: a, end: b, virtualStart: a, virtualEnd: b, gainStart: 1, gainEnd: 1 });
  if (outgoing) pieces.push({ start: outgoing.start, end: outgoing.end,
    virtualStart: outgoing.start,
    virtualEnd: clipEnd(c) + Math.max(0, Math.min((mediaDuration - c.out) / clipSpeed(c), outgoing.end - clipEnd(c))), gainStart: 1, gainEnd: 0 });
  return pieces;
}
export const interpolatePiece = (p: ClipPiece, t: number, a: number, b: number) => a + (b-a) * clamp((t-p.start)/(p.end-p.start));
export function virtualTime(c: Clip, windows: readonly TransitionWindow[], t: number, mediaDuration = c.out) {
  const p = clipPieces(c, windows, mediaDuration).find(p => t >= p.start - 1e-9 && t <= p.end + 1e-9);
  return p ? interpolatePiece(p, t, p.virtualStart, p.virtualEnd) : t;
}
export function transitionRate(c: Clip, windows: readonly TransitionWindow[], t: number, mediaDuration = c.out) {
  const p = clipPieces(c, windows, mediaDuration).find(p => t >= p.start - 1e-9 && t < p.end - 1e-9);
  return p ? (p.virtualEnd-p.virtualStart)/(p.end-p.start) : 1;
}
export type PaintLayer = { clip: Clip; transition?: undefined } | { clip?: undefined; transition: TransitionWindow };
export function paintPlanAt(clips: readonly Clip[], windows: readonly TransitionWindow[], t: number): PaintLayer[] {
  const visible = new Set(clips.map(c => c.id));
  const active = windows.filter(w => visible.has(w.left.id) && visible.has(w.right.id) && activeAt(w.left, windows, t) &&
    w.start <= t + 1e-9 && t < w.end - 1e-9);
  const result: PaintLayer[] = [];
  const used = new Set<string>();
  for (const c of clips) {
    if (!activeAt(c, windows, t) || used.has(c.id)) continue;
    const w = active.find(w => w.left.id === c.id || w.right.id === c.id);
    if (w) { result.push({transition:w}); used.add(w.left.id); used.add(w.right.id); }
    else result.push({clip:c});
  }
  return result;
}
