import { describe, expect, it } from 'vitest';
import type { Doc, MediaItem } from '../../src/types';
import { initialTracks, mediaTrackKind } from '../../src/types';
import { guessKind } from '../../src/lib/media';
import {
  addClip, audibleClips, clampToSource, clipEnd, clipLen, neededMediaIds, pasteClip, splitClip,
  timelineLength, trimEnd, trimStart, updateTrack, visualClips,
} from '../../src/lib/timeline';

const image: MediaItem = { id: 'still', name: 'test.png', kind: 'image', duration: 5,
  width: 320, height: 180, hasAudio: false, meta: '', size: 1, available: true };
const empty: Doc = { tracks: initialTracks(), clips: [], length: 60, range: null };

describe('still image clips', () => {
  it('recognizes all supported file types with MIME or extension and rejects unrelated formats', () => {
    for (const [ext, mime] of [
      ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'],
      ['webp', 'image/webp'], ['gif', 'image/gif'],
    ]) {
      expect(guessKind(new File([], 'unknown', { type: mime }))).toBe('image');
      expect(guessKind(new File([], 'photo.' + ext.toUpperCase()))).toBe('image');
    }
    expect(guessKind(new File([], 'bad.svg', { type: 'image/svg+xml' }))).toBeNull();
    expect(guessKind(new File([], 'video.mp4'))).toBe('video');
    expect(guessKind(new File([], 'audio.wav'))).toBe('audio');
  });

  it('inserts a five-second clip on an ordinary video track, and appends or drops into a free slot', () => {
    expect(mediaTrackKind('image')).toBe('video');
    const first = addClip(empty, image).doc;
    const second = addClip(first, image).doc;
    expect(second.clips.map(c => [c.track, c.start, clipLen(c), c.still])).toEqual(
      [['V1', 0, 5, true], ['V1', 5, 5, true]],
    );
    expect(addClip(second, image, 'V2', 3).doc.clips[2].start).toBe(3);
    expect(() => addClip(empty, image, 'A1')).toThrow();
  });

  it('extends either edge beyond virtual source bounds and grows the timeline', () => {
    const { doc, id } = addClip(empty, image, 'V1', 10);
    const left = trimStart(doc, id, 2);
    expect([left.clips[0].start, clipEnd(left.clips[0]), left.clips[0].in]).toEqual([2, 15, 0]);
    const right = trimEnd(left, id, 80, image.duration);
    expect(clipLen(right.clips[0])).toBe(78);
    expect(timelineLength(right)).toBe(80);
    expect(clampToSource(right, image.id, 1)).toBe(right);
  });

  it('respects neighbors and locked tracks when freely extending', () => {
    let d = addClip(empty, image, 'V1', 0).doc;
    const { doc, id } = addClip(d, image, 'V1', 10);
    d = addClip(doc, image, 'V1', 20).doc;
    d = trimStart(d, id, 0);
    d = trimEnd(d, id, 100, image.duration);
    expect([d.clips[1].start, clipEnd(d.clips[1])]).toEqual([5, 20]);
    const locked = updateTrack(d, 'V1', { locked: true });
    expect(trimEnd(locked, id, 25, image.duration)).toBe(locked);
  });

  it('retains still identity through split, copying, persistence and only visual compositing', () => {
    const { doc, id } = addClip(empty, image);
    const extended = trimEnd(doc, id, 12, image.duration);
    const split = splitClip(extended, id, 7);
    expect(split.doc.clips.map(clipLen)).toEqual([7, 5]);
    const copied = pasteClip(split.doc, split.doc.clips[1], 15).doc;
    const restored: Doc = JSON.parse(JSON.stringify(copied));
    expect(restored.clips.map(c => c.still)).toEqual([true, true, true]);
    expect(visualClips(restored.clips, restored.tracks)).toHaveLength(3);
    expect(audibleClips(restored.clips, restored.tracks)).toEqual([]);
    expect(neededMediaIds(restored.clips, restored.tracks, [image])).toEqual(new Set([image.id]));
  });
});
