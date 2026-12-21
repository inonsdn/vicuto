import { describe, expect, it, vi } from 'vitest';
import type { Doc, MediaItem } from '../../src/types';
import { initialTracks } from '../../src/types';
import {
  addClip, addText, addTrack, audibleClips, getTrack, moveClip, neededMediaIds,
  pasteClip, removeClip, removeRange, removeTrack, reorderTrack, splitClip,
  topVideoAt, trimEnd, trimStart, updateClip, updateText, updateTrack, visualClips,
} from '../../src/lib/timeline';
import { clearProject, loadProject, parseProject, saveProject } from '../../src/lib/storage';
import { historyReducer } from '../../src/state/history';

const empty = (): Doc => ({ tracks: initialTracks(), clips: [], length: 60, range: null });
const media = (id: string, kind: MediaItem['kind'] = 'video', hasAudio = true): MediaItem =>
  ({ id, name: id, kind, duration: 5, hasAudio, meta: '', size: 1, available: true });

describe('dynamic tracks', () => {
  it('creates five video tracks with stable unique IDs, and renames without changing clip ownership', () => {
    let doc = empty();
    for (let i = 0; i < 3; i++) doc = addTrack(doc, 'video');
    const videos = doc.tracks.filter((t) => t.kind === 'video');
    expect(videos).toHaveLength(5);
    expect(new Set(doc.tracks.map((t) => t.id)).size).toBe(9);
    for (const t of videos) doc = addClip(doc, media(t.id), t.id, 0).doc;
    expect(doc.clips).toHaveLength(5);
    expect(topVideoAt(doc, 1)?.track).toBe(videos[0].id);
    const renamed = updateTrack(doc, videos[0].id, { name: '  Intro  ' });
    expect(getTrack(renamed, videos[0].id)?.name).toBe('Intro');
    expect(renamed.clips).toBe(doc.clips);
    expect(updateTrack(renamed, videos[0].id, { name: '  ' })).toBe(renamed);
  });

  it('uses the order for all visible layers; hide and reorder change both render and top-video selection', () => {
    let doc = addClip(empty(), media('bottom'), 'V1', 0).doc;
    doc = addClip(doc, media('top'), 'V2', 0).doc;
    doc = addText(doc, 0).doc;
    expect(visualClips(doc.clips, doc.tracks).map((c) => c.track)).toEqual(['V1', 'V2', 'T1']);
    doc = reorderTrack(doc, 'V1', -1);
    expect(topVideoAt(doc, 1)?.mediaId).toBe('bottom');
    doc = reorderTrack(doc, 'V1', -1);
    expect(visualClips(doc.clips, doc.tracks).map((c) => c.track)).toEqual(['V2', 'T1', 'V1']);
    doc = updateTrack(doc, 'V1', { hidden: true });
    expect(topVideoAt(doc, 1)?.mediaId).toBe('top');
    expect(visualClips(doc.clips, doc.tracks).map((c) => c.track)).toEqual(['V2', 'T1']);
    expect(audibleClips(doc.clips, doc.tracks).map((c) => c.mediaId)).toContain('bottom');
  });

  it('honors track mute, multiple solos, clip mute and linked video sound', () => {
    let doc = addClip(empty(), media('video'), 'V1', 0).doc;
    doc = addClip(doc, media('music', 'audio'), 'A1', 0).doc;
    doc = addClip(doc, media('voice', 'audio'), 'A2', 0).doc;
    const sounds = () => audibleClips(doc.clips, doc.tracks).map((c) => c.mediaId);
    expect(sounds()).toEqual(['video', 'music', 'voice']);
    doc = updateTrack(doc, 'A1', { solo: true });
    expect(sounds()).toEqual(['music']);
    doc = updateTrack(doc, 'V1', { solo: true });
    expect(sounds()).toEqual(['video', 'music']);
    doc = updateTrack(doc, 'A1', { muted: true });
    expect(sounds()).toEqual(['video']);
    doc = updateClip(doc, doc.clips[0].id, { muted: true });
    expect(sounds()).toEqual([]);
    expect(visualClips(doc.clips, doc.tracks)).toHaveLength(1);
    expect(neededMediaIds(doc.clips, doc.tracks, [media('video'), media('music', 'audio'), media('voice', 'audio')])).toEqual(new Set(['video']));
    doc = updateTrack(doc, 'V1', { hidden: true });
    expect(neededMediaIds(doc.clips, doc.tracks, [media('video'), media('music', 'audio'), media('voice', 'audio')])).toEqual(new Set());
  });

  it('protects locked clips and skips locked tracks during default placement and range deletion', () => {
    const { doc: base, id } = addClip(empty(), media('v'), 'V1', 0);
    const doc = updateTrack(base, 'V1', { locked: true });
    expect(moveClip(doc, id, 'V2', 9)).toBe(doc);
    expect(trimStart(doc, id, 1)).toBe(doc);
    expect(trimEnd(doc, id, 4, 5)).toBe(doc);
    expect(splitClip(doc, id, 2)).toEqual({ doc, rightId: null });
    expect(updateClip(doc, id, { volumeDb: 3 })).toBe(doc);
    expect(removeClip(doc, id)).toBe(doc);
    expect(removeTrack(doc, 'V1')).toBe(doc);
    expect(removeRange(doc, ['V1'], 1, 3)).toBe(doc);
    expect(() => addClip(doc, media('another'), 'V1', 0)).toThrow('Unlock');
    const next = addClip(doc, media('new')).doc;
    expect(next.clips[1].track).toBe('V2');
    expect(moveClip(next, next.clips[1].id, 'V1', 0)).toBe(next);
    expect(pasteClip(doc, doc.clips[0], 0).doc.clips[1].track).toBe('V2');
    const allLocked = updateTrack(doc, 'V2', { locked: true });
    expect(() => addClip(allLocked, media('new'))).toThrow('unlock');
    const text = addText(doc, 0);
    expect(updateText(updateTrack(text.doc, 'T1', { locked: true }), text.id, { content: 'No' }).clips.at(-1)?.text?.content).toBe('Title');
  });

  it('deletes a track with its clips atomically and undo/redo restores both', () => {
    const base = addClip(empty(), media('v'), 'V1', 0).doc;
    const next = removeTrack(base, 'V1');
    expect(getTrack(next, 'V1')).toBeUndefined();
    expect(next.clips).toHaveLength(0);
    const history = historyReducer({ doc: base, past: [], future: [] }, { type: 'commit', doc: next });
    const undone = historyReducer(history, { type: 'undo' });
    expect(undone.doc).toBe(base);
    expect(historyReducer(undone, { type: 'redo' }).doc).toBe(next);
    expect(pasteClip(next, base.clips[0], 0, undefined, 'video').doc.clips[0].track).toBe('V2');
  });
});

describe('track storage migration', () => {
  it('maps every v1 track without changing existing clip, media, length or range data', () => {
    let doc = empty();
    for (const t of doc.tracks) {
      if (t.kind === 'text') continue;
      doc = addClip(doc, media(t.id, t.kind), t.id, 0).doc;
    }
    doc = addText(addText(doc, 0).doc, 0).doc;
    const { tracks, ...legacy } = doc;
    const restored = parseProject(JSON.stringify({ name: 'Old', doc: { ...legacy, range: { a: 1, b: 4 } }, media: [media('V1')] }), true)!;
    expect(restored.doc.tracks).toEqual(tracks);
    expect(restored.doc.clips).toEqual(doc.clips);
    expect(restored.doc.range).toEqual({ a: 1, b: 4 });
    expect(restored.media[0]).toMatchObject({ id: 'V1', available: false });
  });

  it('loads v1 only when newer versions are absent and persists v3 flags, order, removals and names', () => {
    const items = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => items.set(k, v),
      removeItem: (k: string) => items.delete(k),
    });
    try {
      items.set('cutline.project.v1', JSON.stringify({ name: 'Legacy', doc: { clips: [], length: 60, range: null }, media: [] }));
      const loaded = loadProject()!;
      expect(loaded.doc.tracks).toHaveLength(6);
      let doc = addTrack(loaded.doc, 'audio');
      const id = doc.tracks.find((t) => !['A1', 'A2'].includes(t.id) && t.kind === 'audio')!.id;
      doc = updateTrack(doc, id, { name: 'Voice', muted: true, solo: true, locked: true });
      doc = reorderTrack(removeTrack(doc, 'V1'), id, -1);
      expect(saveProject({ ...loaded, doc })).toBe(true);
      expect(items.has('cutline.project.v3')).toBe(true);
      expect(loadProject()?.doc).toEqual(doc);
      clearProject();
      expect(loadProject()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
