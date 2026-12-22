import { describe, expect, it } from 'vitest';
import { DEFAULT_TF, initialTracks } from '../../src/types';
import type { Doc, MediaItem } from '../../src/types';
import { addClip, addText, moveClip, splitClip, trimStart, updateTrack } from '../../src/lib/timeline';
import {
  easeProgress, keyAt, setKeyframeEase, textAt, toggleKeyframe, transformAt, updateTextAt, updateTransformAt, visibleKeyTimes,
} from '../../src/lib/keyframes';

const empty = (): Doc => ({ clips: [], tracks: initialTracks(), length: 60, range: null });
const media: MediaItem = { id: 'video', kind: 'video', name: 'video.mp4', duration: 5, hasAudio: false, size: 1, meta: '', available: true };

describe('visual keyframes', () => {
  it('keeps unanimated clips static and creates sorted, editable keys', () => {
    const added = addClip(empty(), media, 'V1', 1);
    let d = updateTransformAt(added.doc, added.id, 1, { scale: 0.5 });
    expect(transformAt(d.clips[0], 3).scale).toBe(0.5);
    d = toggleKeyframe(d, added.id, 1);
    d = toggleKeyframe(d, added.id, 5);
    d = updateTransformAt(d, added.id, 5, { scale: 1.5, x: 0.4, opacity: 0.6, cropL: 0.2, rotation: 90 });
    const c = d.clips[0];
    expect(visibleKeyTimes(c)).toEqual([1, 5]);
    expect(transformAt(c, 3)).toMatchObject({ scale: 1, x: 0.2, opacity: 0.8, cropL: 0.1, rotation: 45 });
    expect(transformAt(c, 9).scale).toBe(1.5);
    expect(transformAt(c, -4).scale).toBe(0.5);
    d = updateTransformAt(d, added.id, 3, { scale: 1.2 });
    expect(d.clips[0].tfKeys?.map((key) => key.time)).toEqual([0, 2, 4]);
    expect(transformAt(d.clips[0], 3).scale).toBe(1.2);
    expect(keyAt(d.clips[0], 3)?.ease).toBe('linear');
  });

  it('supports easing, clipping, splitting and moving using source-time keys', () => {
    const { doc, id } = addClip(empty(), media, 'V1', 0);
    let d = toggleKeyframe(doc, id, 0);
    d = toggleKeyframe(d, id, 4);
    d = updateTransformAt(d, id, 4, { scale: 2 });
    d = setKeyframeEase(d, id, 0, 'ease-in');
    expect(transformAt(d.clips[0], 2).scale).toBeCloseTo(1.25);
    expect(easeProgress(0.5, 'ease-out')).toBe(0.75);
    expect(easeProgress(0.5, 'ease-in-out')).toBe(0.5);
    d = trimStart(d, id, 1);
    expect(transformAt(d.clips[0], 2).scale).toBeCloseTo(1.25);
    const cut = splitClip(d, id, 2);
    expect(cut.rightId).not.toBeNull();
    expect(transformAt(cut.doc.clips[1], 3)).toEqual(transformAt(d.clips[0], 3));
    const moved = moveClip(cut.doc, cut.rightId!, 'V2', 10);
    expect(transformAt(moved.clips[1], 11)).toEqual(transformAt(d.clips[0], 3));
  });

  it('removing final key retains its transform and lock blocks key edits', () => {
    const { doc, id } = addClip(empty(), media, 'V1', 0);
    let d = toggleKeyframe(doc, id, 2);
    d = updateTransformAt(d, id, 2, { x: 0.5 });
    d = toggleKeyframe(d, id, 2);
    expect(d.clips[0].tfKeys).toBeUndefined();
    expect(transformAt(d.clips[0], 3)).toEqual({ ...DEFAULT_TF, x: 0.5 });
    d = updateTrack(d, 'V1', { locked: true });
    expect(toggleKeyframe(d, id, 1)).toBe(d);
    expect(updateTransformAt(d, id, 1, { x: 0.1 })).toBe(d);
  });

  it('interpolates text positions and opacity independently from non-animated style', () => {
    const added = addText(empty(), 0, { content: 'Hello', animIn: 'none', animOut: 'none' });
    let d = toggleKeyframe(added.doc, added.id, 0);
    d = toggleKeyframe(d, added.id, 4);
    d = updateTextAt(d, added.id, 4, { x: 0.4, y: 0.2, opacity: 0.4, content: 'Updated' });
    expect(textAt(d.clips[0], 2)).toMatchObject({ x: 0.2, y: 0.1, opacity: 0.7, content: 'Updated' });
    expect(d.clips[0].textKeys?.length).toBe(2);
    d = toggleKeyframe(d, added.id, 0);
    d = toggleKeyframe(d, added.id, 4);
    expect(d.clips[0].textKeys).toBeUndefined();
    expect(textAt(d.clips[0], 0)).toMatchObject({ x: 0.4, y: 0.2, opacity: 0.4 });
  });
});
