import type { Doc, MediaItem } from '../types';

const KEY = 'cutline.project.v1';

export interface Saved {
  name: string;
  doc: Doc;
  media: MediaItem[];
}

export function loadProject(): Saved | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Saved;
    if (!p || !p.doc || !Array.isArray(p.doc.clips) || !Array.isArray(p.media)) return null;
    return { ...p, media: p.media.map((m) => ({ ...m, available: false })) };
  } catch {
    return null;
  }
}

export function saveProject(s: Saved): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...s, media: s.media.map(({ available: _a, ...m }) => m) }));
    return true;
  } catch {
    return false;
  }
}

export function clearProject() {
  localStorage.removeItem(KEY);
}
