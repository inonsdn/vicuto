import { describe, expect, it } from 'vitest';
import type { Clip, Doc } from '../../src/types';
import { initialTracks } from '../../src/types';
import { clipEnd, removeRange, tracksBetween } from '../../src/lib/timeline';

const clip = (id: string, track: Clip['track'], start: number, inP: number, out: number): Clip => ({ id, mediaId: 'm', track, start, in: inP, out, volumeDb: -3, muted: false });
const doc = (...clips: Clip[]): Doc => ({ tracks: initialTracks(), clips, length: 60, range: null });
const order = initialTracks().map((t) => t.id);

describe('removeRange (segment removal)', () => {
  it('splits a clip that covers the whole range into two, leaving a gap', () => {
    const d = removeRange(doc(clip('a', 'V1', 0, 5, 15)), ['V1'], 3, 6);
    expect(d.clips).toHaveLength(2);
    const [l, r] = d.clips;
    expect([l.id, l.start, l.in, l.out]).toEqual(['a', 0, 5, 8]);
    expect(r.id).not.toBe('a');
    expect([r.start, r.in, r.out]).toEqual([6, 11, 15]);
    expect(clipEnd(r)).toBe(10);
    // other properties are kept on both pieces
    expect(r.volumeDb).toBe(-3);
  });
  it('trims clips that overlap one edge, removes clips inside', () => {
    const d = removeRange(doc(clip('a', 'V1', 0, 0, 4), clip('b', 'V1', 4, 0, 2), clip('c', 'V1', 6, 10, 14)), ['V1'], 3, 8);
    expect(d.clips.map((c) => [c.id, c.start, c.in, c.out])).toEqual([
      ['a', 0, 0, 3],
      ['c', 8, 12, 14],
    ]);
  });
  it('only touches the chosen tracks', () => {
    const base = doc(clip('v', 'V1', 0, 0, 10), clip('x', 'A1', 0, 0, 10));
    const d = removeRange(base, ['V1'], 2, 4);
    expect(d.clips.filter((c) => c.track === 'A1')).toEqual([base.clips[1]]);
    expect(d.clips.filter((c) => c.track === 'V1')).toHaveLength(2);
  });
  it('accepts a reversed range, keeps length and drops tiny leftovers', () => {
    const d = removeRange(doc(clip('a', 'V1', 0, 0, 10)), ['V1'], 9.99, 0.01);
    expect(d.clips).toEqual([]);
    expect(d.length).toBe(60);
  });
  it('returns the same doc when nothing is in the range', () => {
    const base = doc(clip('a', 'V1', 0, 0, 2));
    expect(removeRange(base, ['V1'], 5, 8)).toBe(base);
    expect(removeRange(base, [], 0, 1)).toBe(base);
    expect(removeRange(base, ['V1'], 1, 1)).toBe(base);
  });
  it('tracksBetween returns the tracks in between in order', () => {
    expect(tracksBetween('A1', 'V2', order)).toEqual(['V2', 'V1', 'A1']);
    expect(tracksBetween('A2', 'A2', order)).toEqual(['A2']);
  });
});
