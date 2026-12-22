import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialTracks, type MediaItem } from '../../src/types';
import { settingsOf } from '../../src/lib/projectSettings';
import {
  activeProject, addProject, deleteProject, duplicateProject, exportProjectJSON, importProjectJSON,
  loadProjectLibrary, makeLibrary, makeProject, openProject, orphanedMedia, PROJECT_LIBRARY_KEY,
  readProjectLibrary, referencedMedia, renameProject, replaceProject, saveProjectLibrary,
} from '../../src/lib/projects';

const source: MediaItem = { id: 'sample', name: 'sample.mp4', kind: 'video', duration: 5, size: 80, meta: 'Video', hasAudio: true, available: true };
const doc = { tracks: initialTracks(), length: 60, range: null, clips: [{ id: 'c', mediaId: source.id, track: 'V1', start: 0, in: 0, out: 4, volumeDb: 0, muted: false }], settings: settingsOf({ aspect: '1:1' }), custom: 'preserve-me' };
const sample = () => makeProject('Edit', { name: 'Edit', doc, media: [source] });

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('project library', () => {
  it.each([1, 2, 3])('migrates version %s retaining media and clip IDs', version => {
    const p = sample();
    localStorage.setItem('cutline.project.v' + version, JSON.stringify({
      ...p, doc: version === 1 ? { ...doc, tracks: undefined } : doc,
    }));
    const l = loadProjectLibrary();
    expect(activeProject(l).doc.tracks).toEqual(initialTracks());
    expect(activeProject(l).doc.clips[0].mediaId).toBe(source.id);
    expect(activeProject(l).doc).toMatchObject({ custom: 'preserve-me' });
    expect(saveProjectLibrary(l)).toBe(true);
    expect(activeProject(readProjectLibrary()!).id).toBe(activeProject(l).id);
    expect(activeProject(readProjectLibrary()!).media[0].available).toBe(false);
  });
  it('opens, edits, renames, and duplicates independent docs', () => {
    const first = sample();
    let l = makeLibrary(first);
    l = addProject(l);
    const secondId = l.activeId;
    l = renameProject(l, secondId, 'Second');
    l = replaceProject(l, secondId, { ...activeProject(l), doc: { ...activeProject(l).doc, length: 120 } });
    l = openProject(l, first.id);
    expect(activeProject(l).doc.length).toBe(60);
    l = duplicateProject(l, first.id);
    expect(activeProject(l).name).toBe('Edit copy');
    expect(activeProject(l).id).not.toBe(first.id);
    expect(activeProject(l).doc).not.toBe(first.doc);
    expect(activeProject(l).media[0].id).toBe(source.id);
    const copyId = l.activeId;
    const before = l;
    l = deleteProject(l, first.id);
    expect(orphanedMedia(before, l)).toEqual([]);
    expect(referencedMedia(l).has(source.id)).toBe(true);
    expect(orphanedMedia(l, deleteProject(l, copyId))).toEqual([source.id]);
  });
  it('always retains an active project after deleting the last one', () => {
    const l = makeLibrary();
    expect(activeProject(deleteProject(l, l.activeId)).id).not.toBe(l.activeId);
  });
  it('round-trips JSON and only shares known matching media IDs', () => {
    const p = sample();
    const l = makeLibrary(p);
    const raw = exportProjectJSON(p);
    const restored = activeProject(importProjectJSON(l, raw));
    expect(restored.media[0].id).toBe(source.id);
    expect(restored.media[0].available).toBe(false);
    expect(restored.doc).toMatchObject(doc);
    const foreign = activeProject(importProjectJSON(makeLibrary(), raw));
    expect(foreign.media[0].id).not.toBe(source.id);
    expect(foreign.doc.clips[0].mediaId).toBe(foreign.media[0].id);
    expect(() => importProjectJSON(l, '{}')).toThrow('Unsupported');
  });
  it('rejects corruption without resetting existing storage', () => {
    localStorage.setItem(PROJECT_LIBRARY_KEY, '{invalid');
    expect(() => loadProjectLibrary()).toThrow();
    expect(localStorage.getItem(PROJECT_LIBRARY_KEY)).toBe('{invalid');
  });
});
