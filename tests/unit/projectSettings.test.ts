import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Doc, ProjectAspect } from '../../src/types';
import { initialTracks } from '../../src/types';
import { DEFAULT_PROJECT_SETTINGS, PROJECT_PRESETS, previewSize, settingsOf, validCustomDimension } from '../../src/lib/projectSettings';
import { exportDimensions } from '../../src/engine/exportOptions';
import { clearProject, loadProject, saveProject } from '../../src/lib/storage';
import { historyReducer } from '../../src/state/history';

afterEach(() => vi.unstubAllGlobals());

describe('project dimensions', () => {
  it('keeps legacy 16:9 defaults and preview size', () => {
    expect(settingsOf()).toEqual(DEFAULT_PROJECT_SETTINGS);
    expect(previewSize(settingsOf())).toEqual({ w: 1280, h: 720 });
    expect(exportDimensions('720')).toMatchObject({ w: 1280, h: 720 });
    expect(exportDimensions('1080')).toMatchObject({ w: 1920, h: 1080 });
  });

  it('normalizes every preset and renders/export scales at the same aspect ratio', () => {
    for (const [aspect, { width, height }] of Object.entries(PROJECT_PRESETS)) {
      const st = settingsOf({ aspect, width: 1, height: 1 });
      expect(st).toMatchObject({ aspect, width, height });
      const preview = previewSize(st);
      expect(preview.w / preview.h).toBeCloseTo(width / height, 2);
      expect(Math.max(preview.w, preview.h)).toBeLessThanOrEqual(1280);
      const master = exportDimensions('1080', st);
      expect([master.w, master.h]).toEqual([width, height]);
      for (const res of ['720', '2160'] as const) {
        const out = exportDimensions(res, st);
        expect(out.w % 2).toBe(0);
        expect(out.h % 2).toBe(0);
        expect(out.w / out.h).toBeCloseTo(width / height, 2);
        expect(Math.max(out.w, out.h)).toBeLessThanOrEqual(4096);
      }
    }
  });

  it('defaults malformed settings fields and keeps validated custom dimensions', () => {
    expect(settingsOf({ aspect: '__proto__', fps: 100, background: 'url(bad)' })).toEqual(DEFAULT_PROJECT_SETTINGS);
    const st = settingsOf({ aspect: 'custom', width: 700, height: 1040, background: '#B2AACC', fps: 50 });
    expect(st).toEqual({ aspect: 'custom', width: 700, height: 1040, background: '#b2aacc', fps: 50 });
    expect(exportDimensions('1080', st)).toMatchObject({ w: 700, h: 1040 });
    expect(validCustomDimension(700)).toBe(true);
    for (const invalid of [NaN, Infinity, 0, 701, 4098, 20.5, -16]) expect(validCustomDimension(invalid)).toBe(false);
    expect(settingsOf({ aspect: 'custom', width: 701, height: -10 })).toMatchObject({ width: 1920, height: 1080 });
  });
});

describe('project settings history and migration', () => {
  it('undoes and redoes project settings with the existing document history', () => {
    const old: Doc = { clips: [], tracks: initialTracks(), length: 60, range: null };
    const settings = settingsOf({ aspect: '9:16' });
    const newDoc = { ...old, settings };
    const h = historyReducer({ doc: old, past: [], future: [] }, { type: 'commit', doc: newDoc });
    const u = historyReducer(h, { type: 'undo' });
    expect(settingsOf(u.doc.settings)).toEqual(DEFAULT_PROJECT_SETTINGS);
    expect(historyReducer(u, { type: 'redo' }).doc.settings).toEqual(settings);
  });

  it('migrates v2 tracks and uses the newest saved project after a save', () => {
    const items = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    });
    const doc = { clips: [], tracks: initialTracks().slice(1), length: 20, range: { a: 1, b: 2 } };
    items.set('cutline.project.v2', JSON.stringify({ name: 'Old', doc, media: [] }));
    const loaded = loadProject()!;
    expect(loaded.doc).toEqual({ ...doc, settings: DEFAULT_PROJECT_SETTINGS });
    const aspect: ProjectAspect = '9:16';
    const settings = settingsOf({ aspect, fps: 25, background: '#123456' });
    expect(saveProject({ ...loaded, doc: { ...loaded.doc, settings } })).toBe(true);
    expect(items.has('cutline.project.v3')).toBe(true);
    expect(loadProject()?.doc.settings).toEqual(settings);
    clearProject();
    expect(loadProject()).toBeNull();
  });
});
