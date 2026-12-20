import { describe, expect, it } from 'vitest';
import type { Doc, MediaItem } from '../../src/types';
import { initialTracks } from '../../src/types';
import {
  addClip, clipEnd, clipLen, clipsAt, contentEnd, freeSlot, makeRange, MIN_CLIP, MIN_TIMELINE, moveClip, normalize, pasteClip,
  setLength, snap, splitClip, timelineLength, topVideoAt, trimEnd, trimStart, updateClip,
} from '../../src/lib/timeline';
import { historyReducer, type History } from '../../src/state/history';
import { encodeWav, readWavHeader } from '../../src/lib/wav';
import { dbToFrac, dbToGain, fmtDb, fmtPrecise, fmtTC, fracToDb } from '../../src/lib/time';
import { checkUrl, wavNameFor } from '../../src/lib/urlAudio';
import { estimateMB, videoBitrate } from '../../src/engine/exportOptions';

const vid = (id: string, duration: number): MediaItem => ({ id, name: id + '.mp4', kind: 'video', duration, hasAudio: true, meta: '', size: 1, available: true });
const aud = (id: string, duration: number): MediaItem => ({ ...vid(id, duration), kind: 'audio', name: id + '.wav' });
const empty: Doc = { tracks: initialTracks(), clips: [], length: 60, range: null };
const byId = (d: Doc, id: string) => d.clips.find((c) => c.id === id)!;

describe('trim edge cases', () => {
  it('neighbours on a different track never limit trimming', () => {
    let d = addClip(empty, vid('a', 10), 'V1', 5).doc; // V1 5..15, in 0
    const id = d.clips[0].id;
    d = trimStart(d, id, 8); // V1 8..15, in 3
    d = addClip(d, vid('b', 10), 'V2', 0).doc; // V2 0..10 overlaps in time
    d = addClip(d, vid('c', 3), 'V2', 15).doc; // V2 15..18
    // extend start back over the V2 clip: only limited by the source start
    expect(byId(trimStart(d, id, 0), id)).toMatchObject({ start: 5, in: 0 });
    // trim end forward past V2 neighbour start (15): only limited by the source end
    const e = byId(trimEnd(trimEnd(d, id, 12, 10), id, 100, 10), id);
    expect(clipEnd(e)).toBe(15);
    expect(e.out).toBe(10);
  });

  it('extending start stops at the previous clip on the same track', () => {
    let d = addClip(empty, vid('a', 4), 'V1', 0).doc; // 0..4
    d = addClip(d, vid('b', 10), 'V1', 6).doc; // 6..16
    const id = d.clips[1].id;
    d = trimStart(d, id, 9); // 9..16, in 3
    const c = byId(trimStart(d, id, 0), id);
    expect(c.start).toBe(6);
    expect(c.in).toBe(0);
    // previous clip ends at 4 and the source only allows back to 6
    d = trimEnd(d, d.clips[0].id, 4, 4);
    const d2 = trimStart(d, id, 7.5);
    expect(byId(d2, id)).toMatchObject({ start: 7.5, in: 1.5 });
  });

  it('extending start is limited by the previous clip when it is closer than the source start', () => {
    let d = addClip(empty, vid('a', 5), 'V1', 0).doc; // 0..5
    d = addClip(d, vid('b', 10), 'V1', 6).doc; // 6..16
    const id = d.clips[1].id;
    d = trimStart(d, id, 10); // 10..16, in 4 => source start would allow 6
    d = moveClip(d, id, 'V1', 7); // 7..13 (in 4) => source allows 3, prev ends at 5
    expect(byId(d, id).start).toBe(7);
    const c = byId(trimStart(d, id, 0), id);
    expect(c.start).toBe(5);
    expect(c.in).toBeCloseTo(2);
    expect(clipEnd(c)).toBeCloseTo(13);
  });

  it('trimming end keeps the minimum length and never moves the start', () => {
    const d = addClip(empty, vid('a', 10), 'V1', 3).doc;
    const id = d.clips[0].id;
    const c = byId(trimEnd(d, id, -50, 10), id);
    expect(c.start).toBe(3);
    expect(clipLen(c)).toBeCloseTo(MIN_CLIP);
  });

  it('trimming a clip that is touching a neighbour on the same track cannot extend it', () => {
    let d = addClip(empty, vid('a', 10), 'V1', 0).doc;
    const id = d.clips[0].id;
    d = trimEnd(d, id, 5, 10); // 0..5
    d = addClip(d, vid('b', 2), 'V1', 5).doc; // 5..7 touches
    expect(trimEnd(d, id, 9, 10)).toBe(d);
  });

  it('trimStart and trimEnd on unknown ids are no-ops', () => {
    const d = addClip(empty, vid('a', 10)).doc;
    expect(trimStart(d, 'nope', 1)).toBe(d);
    expect(trimEnd(d, 'nope', 1, 10)).toBe(d);
  });

  it('extending the end grows the timeline (normalize)', () => {
    let d: Doc = { ...empty, length: 10 };
    d = addClip(d, vid('a', 20), 'V1', 0).doc; // 0..20 -> length 20
    const id = d.clips[0].id;
    d = trimEnd(d, id, 5, 20);
    expect(d.length).toBe(20); // stored length does not shrink by itself
    d = setLength(d, 10);
    expect(d.length).toBe(10);
    d = trimEnd(d, id, 14.3, 20);
    expect(timelineLength(d)).toBe(15);
  });
});

describe('split edge cases', () => {
  it('split keeps volume and mute on both parts and the parts are contiguous', () => {
    let d = addClip(empty, aud('a', 10), 'A1', 2).doc;
    const id = d.clips[0].id;
    d = updateClip(d, id, { volumeDb: -12, muted: true });
    const r = splitClip(d, id, 5.5);
    const [l, rr] = r.doc.clips;
    expect(l).toMatchObject({ volumeDb: -12, muted: true, out: 3.5 });
    expect(rr).toMatchObject({ volumeDb: -12, muted: true, start: 5.5, in: 3.5, out: 10 });
    expect(clipEnd(l)).toBe(rr.start);
  });

  it('split exactly at a clip edge does nothing', () => {
    const d = addClip(empty, vid('a', 10), 'V1', 2).doc;
    const id = d.clips[0].id;
    expect(splitClip(d, id, 2).rightId).toBeNull();
    expect(splitClip(d, id, 12).rightId).toBeNull();
  });

  it('split twice and the pieces still cover the original source', () => {
    let d = addClip(empty, vid('a', 10), 'V1', 0).doc;
    const r1 = splitClip(d, d.clips[0].id, 3);
    const r2 = splitClip(r1.doc, r1.rightId!, 7);
    d = r2.doc;
    expect(d.clips.map((c) => [c.start, c.in, c.out])).toEqual([[0, 0, 3], [3, 3, 7], [7, 7, 10]]);
  });

  // Regression test: splitClip accepts a cut 0
  it('split never creates a piece shorter than MIN_CLIP', () => {
    const d = addClip(empty, vid('a', 10), 'V1', 0).doc;
    const r = splitClip(d, d.clips[0].id, 0.06);
    for (const c of r.doc.clips) expect(clipLen(c)).toBeGreaterThanOrEqual(MIN_CLIP - 1e-9);
  });
});

describe('undo / redo with split', () => {
  const h0 = (doc: Doc): History => ({ doc, past: [], future: [] });

  it('split, undo, redo, then a new edit clears redo', () => {
    const d0 = addClip(empty, vid('a', 10), 'V1', 0).doc;
    let h = h0(d0);
    const { doc: d1 } = splitClip(d0, d0.clips[0].id, 4);
    h = historyReducer(h, { type: 'commit', doc: d1 });
    expect(h.doc.clips).toHaveLength(2);
    h = historyReducer(h, { type: 'undo' });
    expect(h.doc).toBe(d0);
    expect(h.future).toHaveLength(1);
    h = historyReducer(h, { type: 'redo' });
    expect(h.doc).toBe(d1);
    h = historyReducer(h, { type: 'undo' });
    const d2 = setLength(h.doc, 70);
    h = historyReducer(h, { type: 'commit', doc: d2 });
    expect(h.future).toHaveLength(0);
    expect(historyReducer(h, { type: 'redo' })).toBe(h);
  });

  it('undo/redo with empty stacks are no-ops', () => {
    const h = h0(empty);
    expect(historyReducer(h, { type: 'undo' })).toBe(h);
    expect(historyReducer(h, { type: 'redo' })).toBe(h);
  });

  it('a drag (live updates then commit with base) is one undo step', () => {
    const d0 = addClip(empty, vid('a', 5), 'V1', 0).doc;
    const id = d0.clips[0].id;
    let h = h0(d0);
    let last = d0;
    for (const x of [1, 2, 3]) {
      last = moveClip(d0, id, 'V1', x);
      h = historyReducer(h, { type: 'live', doc: last });
    }
    h = historyReducer(h, { type: 'commit', doc: last, base: d0 });
    expect(h.past).toEqual([d0]);
    expect(byId(h.doc, id).start).toBe(3);
    h = historyReducer(h, { type: 'undo' });
    expect(byId(h.doc, id).start).toBe(0);
  });

  it('commit of an unchanged doc adds no undo entry', () => {
    const h = h0(empty);
    expect(historyReducer(h, { type: 'commit', doc: empty })).toBe(h);
  });

  it('history keeps at most 100 steps', () => {
    let h = h0(empty);
    for (let i = 0; i < 130; i++) h = historyReducer(h, { type: 'commit', doc: { ...h.doc, length: 60 + i + 1 } });
    expect(h.past).toHaveLength(100);
  });

  // Regression test: setLength always returns a new object, so pressing "-10s" when the timeline is
  it('setLength at the floor returns the same doc (no no-op undo entry)', () => {
    const d: Doc = { ...empty, length: MIN_TIMELINE };
    expect(setLength(d, MIN_TIMELINE - 10)).toBe(d);
  });
});

describe('timeline length floor', () => {
  it('never goes below 10 s, even when empty', () => {
    expect(setLength(empty, -100).length).toBe(MIN_TIMELINE);
    expect(setLength(empty, 3).length).toBe(10);
    expect(timelineLength({ tracks: initialTracks(), clips: [], length: 0, range: null })).toBe(10);
  });
  it('content length is rounded up to whole seconds', () => {
    const d = addClip({ ...empty, length: 10 }, vid('a', 12.2)).doc;
    expect(setLength(d, 0).length).toBe(13);
  });
  it('length rounds to whole seconds', () => {
    expect(setLength(empty, 24.6).length).toBe(25);
  });
  it('shortening keeps a range that fits and drops one that starts past the end', () => {
    const d: Doc = { ...empty, range: { a: 2, b: 8 } };
    expect(setLength(d, 10).range).toEqual({ a: 2, b: 8 });
    expect(setLength({ ...empty, range: { a: 10, b: 20 } }, 10).range).toBeNull();
  });
  it('normalize returns the same object when nothing changes', () => {
    const d = addClip(empty, vid('a', 5)).doc;
    expect(normalize(d)).toBe(d);
  });
  it('a clip ending on a whole second does not add an extra second', () => {
    const d = addClip({ ...empty, length: 10 }, vid('a', 0.1 + 0.2 + 11.7)).doc;
    expect(timelineLength(d)).toBe(12);
  });
});

describe('paste beyond the end', () => {
  it('auto-grows the timeline', () => {
    let d: Doc = { ...empty, length: 10 };
    d = addClip(d, vid('a', 4)).doc;
    const r = pasteClip(d, d.clips[0], 10);
    expect(byId(r.doc, r.id).start).toBe(10);
    expect(r.doc.length).toBe(14);
  });
  it('paste onto another track of the same kind is allowed; of another kind is ignored', () => {
    const d = addClip(empty, vid('a', 4)).doc;
    const v2 = pasteClip(d, d.clips[0], 0, 'V2');
    expect(byId(v2.doc, v2.id)).toMatchObject({ track: 'V2', start: 0 });
    const r = pasteClip(d, d.clips[0], 0, 'A1');
    expect(byId(r.doc, r.id).track).toBe('V1');
    expect(byId(r.doc, r.id).start).toBe(4); // occupied at 0 -> closest free
  });
  it('pasting a trimmed clip keeps its in/out', () => {
    let d = addClip(empty, vid('a', 10)).doc;
    const id = d.clips[0].id;
    d = trimStart(trimEnd(d, id, 7, 10), id, 2);
    const r = pasteClip(d, byId(d, id), 30);
    expect(byId(r.doc, r.id)).toMatchObject({ start: 30, in: 2, out: 7 });
  });
});

describe('placement and preview helpers', () => {
  it('freeSlot never returns a negative start and prefers the nearest fitting gap', () => {
    let d = addClip(empty, vid('a', 5), 'V1', 0).doc;
    d = addClip(d, vid('b', 5), 'V1', 8).doc; // gap 5..8
    expect(freeSlot(d.clips, 'V1', 3, -4)).toBe(5);
    expect(freeSlot(d.clips, 'V1', 3, 6)).toBe(5);
    expect(freeSlot(d.clips, 'V1', 4, 6)).toBe(13);
  });
  it('moving onto a track occupied in time chooses the nearest free spot', () => {
    let d = addClip(empty, vid('a', 5), 'V1', 0).doc;
    d = addClip(d, vid('b', 5), 'V2', 0).doc;
    const id = d.clips[1].id;
    expect(byId(moveClip(d, id, 'V1', 1), id)).toMatchObject({ track: 'V1', start: 5 });
  });
  it('clipsAt is half-open: a clip ending at t is not at t', () => {
    let d = addClip(empty, vid('a', 5), 'V1', 0).doc;
    d = addClip(d, vid('b', 5), 'V1', 5).doc;
    expect(clipsAt(d.clips, 5).map((c) => c.mediaId)).toEqual(['b']);
    expect(topVideoAt(d, 10)).toBeNull();
  });
  it('V2 wins only where it exists', () => {
    let d = addClip(empty, vid('low', 10), 'V1', 0).doc;
    d = addClip(d, vid('top', 3), 'V2', 1).doc;
    expect(topVideoAt(d, 0.5)?.mediaId).toBe('low');
    expect(topVideoAt(d, 1)?.mediaId).toBe('top');
    expect(topVideoAt(d, 4)?.mediaId).toBe('low');
  });
  it('snap picks the nearest point within the threshold', () => {
    expect(snap(4.9, [0, 5.2, 4.8], 0.3)).toBe(4.8);
    expect(snap(4.9, [6], 0.3)).toBe(4.9);
  });
  it('makeRange clamps to the timeline and rounds to hundredths', () => {
    expect(makeRange(-3, 4.567, 10)).toEqual({ a: 0, b: 4.57 });
    expect(makeRange(8, 30, 10)).toEqual({ a: 8, b: 10 });
    expect(makeRange(12, 30, 10)).toBeNull();
  });
  it('contentEnd of nothing is 0', () => {
    expect(contentEnd([])).toBe(0);
  });
});

describe('wav and formatting', () => {
  it('encodes interleaved stereo frames in order', () => {
    const l = new Float32Array([0.25, -0.25]);
    const r = new Float32Array([0.5, -0.5]);
    const v = new DataView(encodeWav([l, r], 44100));
    expect([0, 2, 4, 6].map((o) => v.getInt16(44 + o, true))).toEqual([8192, 16384, -8192, -16384]);
    expect(v.getUint32(28, true)).toBe(44100 * 4); // byte rate
    expect(v.getUint16(32, true)).toBe(4); // block align
    expect(v.getUint32(4, true)).toBe(36 + 8);
  });
  it('handles an empty buffer', () => {
    const h = readWavHeader(encodeWav([new Float32Array(0), new Float32Array(0)], 44100));
    expect(h).toMatchObject({ channels: 2, dataSize: 0, sampleRate: 44100 });
  });
  it('-30 dB is about 0.0316 gain', () => {
    expect(dbToGain(-30)).toBeCloseTo(0.03162, 4);
    expect(dbToGain(12)).toBeCloseTo(3.981, 2);
    expect(fmtDb(-30, false)).toBe('−30 dB');
  });
  it('time formatting edge cases', () => {
    expect(fmtTC(-1)).toBe('00:00:00.00');
    expect(fmtTC(3600)).toBe('01:00:00.00');
    expect(fmtPrecise(59.96)).toBe('1:00.0');
  });
  it('url helpers', () => {
    expect(checkUrl('  https://a.test/x.mp3  ')?.href).toBe('https://a.test/x.mp3');
    expect(checkUrl('javascript:alert(1)')).toBeNull();
    expect(wavNameFor(new URL('https://a.test/x'), "attachment; filename*=UTF-8''na%C3%AFve%20song.mp3")).toBe('naïve song.wav');
    expect(wavNameFor(new URL('https://a.test/a/b/c:d.mp3?x=.ogg'))).toBe('c_d.wav');
  });
  it('export size estimate', () => {
    expect(videoBitrate('720', 'std')).toBe(5_000_000);
    expect(estimateMB(0, '720', 'draft')).toBe(1);
    expect(estimateMB(60, '1080', 'std')).toBe(Math.round(((10_000_000 + 192_000) * 60) / 8 / 1e6));
  });
});

describe('volume line mapping', () => {
  it('maps +12 dB to the top and −30 dB to the bottom, clamped', () => {
    expect(dbToFrac(12)).toBe(0);
    expect(dbToFrac(-30)).toBe(1);
    expect(dbToFrac(0)).toBeCloseTo(12 / 42);
    expect(dbToFrac(50)).toBe(0);
    expect(dbToFrac(-99)).toBe(1);
  });
  it('round-trips whole dB values and clamps outside the band', () => {
    for (let db = -30; db <= 12; db++) expect(fracToDb(dbToFrac(db))).toBe(db);
    expect(fracToDb(-1)).toBe(12);
    expect(fracToDb(2)).toBe(-30);
  });
});
