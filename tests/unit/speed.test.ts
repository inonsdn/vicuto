import { describe, expect, it } from 'vitest';
import type { Clip, Doc, MediaItem } from '../../src/types';
import { initialTracks } from '../../src/types';
import { addClip, addText, clipEnd, clipLen, clipSourceTime, clipSpeed, removeRange, setClipSpeed, splitClip, trimEnd, trimStart, updateTrack } from '../../src/lib/timeline';
import { stretchPreviewChannels } from '../../src/lib/speedAudio';

const media: MediaItem = { id: 'm', name: 'clip.mp4', kind: 'video', duration: 8, hasAudio: true, meta: '', size: 1, available: true };
const empty: Doc = { tracks: initialTracks(), clips: [], length: 60, range: null };
const byId = (d: Doc, id: string) => d.clips.find((c) => c.id === id)!;

describe('clip speed', () => {
  it('preserves source span and maps absolute timeline to source time', () => {
    const a = addClip(empty, media, 'V1', 3);
    expect(clipSpeed(byId(a.doc, a.id))).toBe(1);
    let d = setClipSpeed(a.doc, a.id, 2);
    expect(byId(d, a.id)).toMatchObject({ in: 0, out: 8, start: 3, speed: 2 });
    expect(clipLen(byId(d, a.id))).toBe(4);
    expect(clipEnd(byId(d, a.id))).toBe(7);
    expect(clipSourceTime(byId(d, a.id), 4.25)).toBe(2.5);
    d = setClipSpeed(d, a.id, 0.25);
    expect(clipLen(byId(d, a.id))).toBe(32);
    expect(clipSourceTime(byId(d, a.id), 7)).toBe(1);
  });

  it('handles trim start/end, split, range cut and short clips in timeline seconds', () => {
    const a = addClip(empty, media, 'V1', 2);
    let d = setClipSpeed(a.doc, a.id, 2);
    d = trimStart(d, a.id, 3);
    expect(byId(d, a.id)).toMatchObject({ start: 3, in: 2, out: 8 });
    expect(clipEnd(byId(d, a.id))).toBe(6);
    d = trimEnd(d, a.id, 5, media.duration);
    expect(byId(d, a.id).out).toBe(6);
    const split = splitClip(d, a.id, 4);
    expect(split.rightId).toBeTruthy();
    expect(byId(split.doc, a.id).out).toBe(4);
    expect(byId(split.doc, split.rightId!)).toMatchObject({ start: 4, in: 4, out: 6, speed: 2 });
    const cut = removeRange(d, ['V1'], 3.5, 4.5);
    expect(cut.clips[0].out).toBe(3);
    expect(cut.clips[1]).toMatchObject({ start: 4.5, in: 5, out: 6 });
    const tiny: Clip = { ...byId(a.doc, a.id), out: 0.1 };
    const short = setClipSpeed({ ...a.doc, clips: [tiny] }, a.id, 4);
    expect(clipLen(short.clips[0])).toBeCloseTo(0.025);
    expect(clipLen(trimStart(short, a.id, 2.2).clips[0])).toBeGreaterThan(0);
  });

  it('pushes overlapping subsequent clips without moving other tracks and grows timeline', () => {
    const a = addClip({ ...empty, length: 10 }, media, 'V1', 0);
    const b = addClip(a.doc, media, 'V1', 9);
    const c = addClip(b.doc, media, 'V1', 20);
    const other = addClip(c.doc, media, 'V2', 4);
    const d = setClipSpeed(other.doc, a.id, 0.25);
    expect(byId(d, a.id).start).toBe(0);
    expect(byId(d, b.id).start).toBe(32);
    expect(byId(d, c.id).start).toBe(40);
    expect(byId(d, other.id).start).toBe(4);
    expect(d.length).toBe(48);
  });

  it('keeps still images at normal virtual time and extends them without a media bound', () => {
    const still: MediaItem = { ...media, kind: 'image', duration: 5, hasAudio: false };
    const a = addClip(empty, still, 'V1', 2);
    expect(setClipSpeed(a.doc, a.id, 2)).toBe(a.doc);
    expect(clipSpeed({ ...byId(a.doc, a.id), speed: 4 })).toBe(1);
    const extended = trimEnd(a.doc, a.id, 12, still.duration);
    expect(clipLen(byId(extended, a.id))).toBe(10);
    expect(clipLen(byId(trimStart(extended, a.id, 0), a.id))).toBe(12);
  });

  it('clamps input, honors locked tracks, and does not change text speed', () => {
    const a = addClip(empty, media);
    expect(setClipSpeed(a.doc, a.id, NaN)).toBe(a.doc);
    expect(clipSpeed(byId(setClipSpeed(a.doc, a.id, 0), a.id))).toBe(0.25);
    expect(clipSpeed(byId(setClipSpeed(a.doc, a.id, 20), a.id))).toBe(4);
    const locked = updateTrack(a.doc, 'V1', { locked: true });
    expect(setClipSpeed(locked, a.id, 3)).toBe(locked);
    const text = addText(empty, 0);
    expect(setClipSpeed(text.doc, text.id, 3)).toBe(text.doc);
  });
});

describe('pitch-preserved preview audio', () => {
  it('stretches a sinusoid at 2x without doubling its pitch and preserves channel alignment', () => {
    const sr = 8000, freq = 440;
    const input = Float32Array.from({ length: sr }, (_, i) => Math.sin(2 * Math.PI * freq * i / sr));
    const second = input.map((value) => -value * 0.5);
    const out = stretchPreviewChannels([input, second], sr, 0, 1, 2)!;
    expect(out[0]).toHaveLength(sr / 2);
    let crossings = 0;
    for (let i = 400; i < out[0].length; i++) {
      if (out[0][i - 1] <= 0 && out[0][i] > 0) crossings++;
      expect(out[1][i]).toBeCloseTo(-out[0][i] * 0.5, 5);
    }
    const measured = crossings / ((out[0].length - 400) / sr);
    expect(measured).toBeGreaterThan(420);
    expect(measured).toBeLessThan(460);
    expect(stretchPreviewChannels([input], sr, 0, 1, 0.25)?.[0].length).toBe(sr * 4);
  });
  it('falls back on very short or overlong stretches', () => {
    expect(stretchPreviewChannels([new Float32Array(20)], 8000, 0, 1, 2)).toBeNull();
    expect(stretchPreviewChannels([new Float32Array(8000 * 10)], 8000, 0, 10, 0.25)).toBeNull();
  });
});
