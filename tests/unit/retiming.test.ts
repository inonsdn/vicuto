import { describe, expect, it } from 'vitest';
import type { Clip, Doc, MediaItem } from '../../src/types';
import { initialTracks } from '../../src/types';
import { addClip, clipEnd, clipFrameTime, clipLen, clipRateAt, clipSourceTime, clipTimelineTime, insertFreezeFrame, audibleClips, removeRange, setClipSpeed, setSpeedRamp, splitClip, toggleReverse, trimEnd, trimStart, updateTrack } from '../../src/lib/timeline';
import { mapAudioChannels } from '../../src/lib/mappedAudio';

const media: MediaItem = { id: 'm', name: 'clip.mp4', kind: 'video', duration: 8, hasAudio: true, meta: '', size: 1, available: true };
const empty: Doc = { tracks: initialTracks(), clips: [], length: 60, range: null };
const item = (d: Doc, id: string) => d.clips.find((c) => c.id === id)!;

describe('advanced retiming', () => {
  it('maps reverse source time and inverse, splits and trims without flipping source bounds', () => {
    const added = addClip(empty, media, 'V1', 2);
    const d = toggleReverse(setClipSpeed(added.doc, added.id, 2), added.id);
    const c = item(d, added.id);
    expect(clipLen(c)).toBe(4);
    expect(clipSourceTime(c, 2)).toBe(8);
    expect(clipFrameTime(c, 2)).toBeLessThan(8);
    expect(clipSourceTime(c, 3.5)).toBe(5);
    expect(clipTimelineTime(c, 5)).toBeCloseTo(3.5);
    const split = splitClip(d, added.id, 4);
    expect(item(split.doc, added.id)).toMatchObject({ in: 4, out: 8, start: 2, reverse: true });
    expect(item(split.doc, split.rightId!)).toMatchObject({ in: 0, out: 4, start: 4, reverse: true });
    expect(item(trimStart(d, c.id, 3, 8), c.id)).toMatchObject({ in: 0, out: 6, start: 3 });
    expect(item(trimEnd(d, c.id, 5, 8), c.id)).toMatchObject({ in: 2, out: 8 });
  });

  it('integrates a ramp and preserves exact subcurve source times through split and range cuts', () => {
    const a = addClip(empty, media, 'V1', 2);
    let d = setSpeedRamp(a.doc, a.id, 0.5, 3.5);
    let c = item(d, a.id);
    expect(clipEnd(c)).toBe(6);
    expect(clipRateAt(c, 4)).toBe(2);
    expect(clipSourceTime(c, 4)).toBe(2.5);
    for (const t of [2, 2.125, 3, 4, 5.5, 6]) expect(clipTimelineTime(c, clipSourceTime(c, t))).toBeCloseTo(t, 8);
    for (const reverse of [false, true]) {
      if (reverse) { d = toggleReverse(d, c.id); c = item(d, c.id); }
      const orig = c;
      const split = splitClip(d, a.id, 4);
      for (const part of split.doc.clips) {
        for (const fraction of [0, 0.2, 0.8, 1]) {
          const t = part.start + fraction * clipLen(part);
          expect(clipSourceTime(part, t)).toBeCloseTo(clipSourceTime(orig, t), 8);
        }
      }
      const cut = removeRange(d, ['V1'], 3, 5);
      expect(cut.clips).toHaveLength(2);
      expect(clipSourceTime(cut.clips[1], 5.6)).toBeCloseTo(clipSourceTime(orig, 5.6));
      expect(clipTimelineTime(orig, clipSourceTime(orig, 4.2))).toBeCloseTo(4.2, 8);
    }
  });

  it('inserts a silent held frame and only pushes later clips on that track', () => {
    const a = addClip(empty, media, 'V1', 0);
    const b = addClip(a.doc, media, 'V1', 8);
    const other = addClip(b.doc, media, 'V2', 3);
    const result = insertFreezeFrame(other.doc, a.id, 3, 2);
    expect(result.id).toBeTruthy();
    const freeze = item(result.doc, result.id!);
    expect(freeze).toMatchObject({ freezeFrame: 3, muted: true, start: 3 });
    expect(clipEnd(freeze)).toBe(5);
    expect(clipSourceTime(freeze, 4.7)).toBe(3);
    expect(clipFrameTime(freeze, 4.7)).toBe(3);
    expect(audibleClips(result.doc.clips, result.doc.tracks)).not.toContain(freeze);
    expect(item(result.doc, b.id).start).toBe(10);
    expect(item(result.doc, other.id).start).toBe(3);
    expect(result.doc.clips.filter((c) => c.track === 'V1').map((c) => [c.start, clipEnd(c)])).toEqual([[0,3],[3,5],[5,10],[10,18]]);
    expect(setClipSpeed(result.doc, freeze.id, 4)).toBe(result.doc);
    expect(clipLen(item(trimEnd(result.doc, freeze.id, 4, 8), freeze.id))).toBe(1);
    const locked = updateTrack(a.doc, 'V1', { locked: true });
    expect(insertFreezeFrame(locked, a.id, 3).doc).toBe(locked);
  });

  it('samples reversed and ramped audio by the same exact source mapping in independent chunks', () => {
    const c: Clip = { id: 'c', mediaId: 'm', track: 'V1', start: 2, in: 0, out: 4, muted: false, volumeDb: 0, reverse: true };
    const sr = 100, input = Float32Array.from({ length: sr * 4 }, (_, i) => i / 400);
    const reverse = mapAudioChannels([input], sr, c, 2, 6)[0];
    expect(reverse[0]).toBeCloseTo(input[399]);
    expect(reverse[399]).toBeCloseTo(input[0]);
    const ramp: Clip = { ...c, reverse: false, speedRamp: { start: 0.5, end: 3.5 } };
    const all = mapAudioChannels([input], sr, ramp, 2, 4)[0];
    const first = mapAudioChannels([input], sr, ramp, 2, 3)[0];
    const second = mapAudioChannels([input], sr, ramp, 3, 4)[0];
    expect(all.length).toBe(200);
    for (let i = 0; i < all.length; i++) {
      expect(all[i]).toBeCloseTo(clipSourceTime(ramp, 2 + i / sr) / 4, 3);
      expect(all[i]).toBeCloseTo(i < 100 ? first[i] : second[i - 100], 5);
    }
  });
});
