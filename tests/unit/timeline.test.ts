import { describe, expect, it } from 'vitest';
import type { Doc, MediaItem } from '../../src/types';
import { initialTracks } from '../../src/types';
import {
  addClip, clipEnd, freeSlot, makeRange, moveClip, pasteClip, removeClip, setLength, snapMove, splitClip,
  timelineLength, topVideoAt, trimEnd, trimStart, usage,
} from '../../src/lib/timeline';

const vid = (id: string, duration: number): MediaItem => ({ id, name: id + '.mp4', kind: 'video', duration, hasAudio: true, meta: '', size: 1, available: true });
const aud = (id: string, duration: number): MediaItem => ({ ...vid(id, duration), kind: 'audio', name: id + '.wav' });
const empty: Doc = { tracks: initialTracks(), clips: [], length: 60, range: null };

describe('adding clips', () => {
  it('appends to the end of the track and allows the same file many times', () => {
    let d = empty;
    const m = vid('m1', 10);
    d = addClip(d, m).doc;
    d = addClip(d, m).doc;
    d = addClip(d, m).doc;
    expect(d.clips.map((c) => c.start)).toEqual([0, 10, 20]);
    expect(d.clips.every((c) => c.track === 'V1')).toBe(true);
    expect(usage(d.clips).get('m1')).toBe(3);
  });

  it('puts audio on the shorter audio track', () => {
    let d = addClip(empty, aud('a', 30)).doc;
    d = addClip(d, aud('b', 5)).doc;
    expect(d.clips[1].track).toBe('A2');
  });

  it('grows the timeline when a clip goes past the end', () => {
    const d = addClip(empty, vid('long', 95.2)).doc;
    expect(timelineLength(d)).toBe(96);
    expect(d.length).toBe(96);
  });

  it('refuses audio on a video track', () => {
    expect(() => addClip(empty, aud('a', 3), 'V1')).toThrow();
  });

  it('dropping onto an occupied spot moves to the closest free spot', () => {
    let d = addClip(empty, vid('m', 10), 'V1', 0).doc;
    d = addClip(d, vid('n', 4), 'V1', 3).doc;
    expect(d.clips[1].start).toBe(10);
  });
});

describe('freeSlot', () => {
  it('uses a gap that fits', () => {
    let d = addClip(empty, vid('m', 5), 'V1', 0).doc;
    d = addClip(d, vid('m', 5), 'V1', 20).doc;
    expect(freeSlot(d.clips, 'V1', 10, 7)).toBe(7);
    expect(freeSlot(d.clips, 'V1', 16, 7)).toBe(25);
  });
});

describe('trim and extend', () => {
  const base = () => {
    const d = addClip(empty, vid('m', 20), 'V1', 10).doc;
    const id = d.clips[0].id;
    return { d: trimEnd(trimStart(d, id, 12), id, 25, 20), id };
  };
  it('trims start and end', () => {
    const { d } = base();
    const c = d.clips[0];
    expect([c.start, c.in, c.out]).toEqual([12, 2, 15]);
  });
  it('extends back but not past the source start', () => {
    const { d, id } = base();
    const c = trimStart(d, id, 0).clips[0];
    expect([c.start, c.in]).toEqual([10, 0]);
  });
  it('extends the end but not past the source end', () => {
    const { d, id } = base();
    const c = trimEnd(d, id, 100, 20).clips[0];
    expect(c.out).toBe(20);
    expect(clipEnd(c)).toBe(30);
  });
  it('does not overlap a neighbour', () => {
    let { d, id } = base();
    d = addClip(d, vid('x', 3), 'V1', 26).doc;
    expect(clipEnd(trimEnd(d, id, 40, 20).clips.find((c) => c.id === id)!)).toBe(26);
  });
  it('keeps a minimum length', () => {
    const { d, id } = base();
    const c = trimStart(d, id, 1000).clips[0];
    expect(c.out - c.in).toBeCloseTo(0.1);
  });
});

describe('split, remove, move, paste', () => {
  it('splits at the playhead into two clips that play the same source', () => {
    const d0 = addClip(empty, vid('m', 10), 'V1', 5).doc;
    const { doc, rightId } = splitClip(d0, d0.clips[0].id, 8);
    expect(doc.clips).toHaveLength(2);
    const [l, r] = doc.clips;
    expect([l.start, l.in, l.out]).toEqual([5, 0, 3]);
    expect([r.id, r.start, r.in, r.out]).toEqual([rightId, 8, 3, 10]);
  });
  it('does nothing when the playhead is outside the clip', () => {
    const d0 = addClip(empty, vid('m', 10)).doc;
    expect(splitClip(d0, d0.clips[0].id, 20).rightId).toBeNull();
  });
  it('removes', () => {
    const d0 = addClip(empty, vid('m', 10)).doc;
    expect(removeClip(d0, d0.clips[0].id).clips).toHaveLength(0);
  });
  it('moves between tracks of the same kind only', () => {
    const d0 = addClip(empty, vid('m', 10)).doc;
    const id = d0.clips[0].id;
    expect(moveClip(d0, id, 'V2', 4).clips[0]).toMatchObject({ track: 'V2', start: 4 });
    expect(moveClip(d0, id, 'A1', 4).clips[0].track).toBe('V1');
  });
  it('paste extends the timeline', () => {
    const d0 = addClip(empty, vid('m', 50)).doc;
    const r = pasteClip(d0, d0.clips[0], 55);
    expect(r.doc.clips[1].start).toBe(55);
    expect(timelineLength(r.doc)).toBe(105);
  });
});

describe('timeline length and range', () => {
  it('manual length cannot go below the content', () => {
    const d0 = addClip(empty, vid('m', 42)).doc;
    expect(setLength(d0, 70).length).toBe(70);
    expect(setLength(d0, 10).length).toBe(42);
  });
  it('shortening clips the range', () => {
    const d0 = { ...empty, range: { a: 40, b: 55 } };
    expect(setLength(d0, 50).range).toEqual({ a: 40, b: 50 });
    expect(setLength(d0, 30).range).toBeNull();
  });
  it('makeRange orders and clamps', () => {
    expect(makeRange(30, 10, 20)).toEqual({ a: 10, b: 20 });
    expect(makeRange(5, 5.01, 20)).toBeNull();
  });
});

describe('preview order and snapping', () => {
  it('Video 2 wins over Video 1', () => {
    let d = addClip(empty, vid('low', 10), 'V1', 0).doc;
    d = addClip(d, vid('top', 5), 'V2', 2).doc;
    expect(topVideoAt(d, 3)?.mediaId).toBe('top');
    expect(topVideoAt(d, 8)?.mediaId).toBe('low');
  });
  it('snaps a moving clip by start or end', () => {
    expect(snapMove(9.6, 5, [10], 0.5)).toBe(10);
    expect(snapMove(4.7, 5, [10], 0.5)).toBe(5);
    expect(snapMove(3, 5, [10], 0.5)).toBe(3);
  });
});

describe('timeline length rounding', () => {
  it('ignores tiny overhangs such as audio padding', () => {
    const m = vid('m', 10.021);
    let d: Doc = { tracks: initialTracks(), clips: [], length: 10, range: null };
    d = addClip(d, m).doc;
    d = addClip(d, m).doc;
    expect(timelineLength(d)).toBe(21 - 1); // 20.04 s of content -> 0:20, not 0:21
    d = addClip(d, vid('x', 0.5)).doc;
    expect(timelineLength(d)).toBe(21);
  });
});
