import type { Doc, MediaItem, Track } from '../types';
import { initialTracks } from '../types';

const KEY = 'cutline.project.v2';
const LEGACY_KEY = 'cutline.project.v1';

export interface Saved {
  name: string;
  doc: Doc;
  media: MediaItem[];
}

function validTracks(value: unknown): value is Track[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  return value.every((t) => {
    if (!t || typeof t.id !== 'string' || ids.has(t.id) || typeof t.name !== 'string' ||
        !['video', 'audio', 'text'].includes(t.kind) ||
        !['muted', 'solo', 'hidden', 'locked'].every((key) => typeof t[key] === 'boolean')) return false;
    ids.add(t.id);
    return true;
  });
}

function validNested(doc:Doc,depth=0):boolean{
  if(depth>32||!doc||!validTracks(doc.tracks)||!Array.isArray(doc.clips))return false;
  const ids=new Set(doc.tracks.map(t=>t.id));
  return doc.clips.every(c=>c&&ids.has(c.track)&&(!c.compound||(typeof c.compound.name==='string'&&Number.isFinite(c.start)&&Number.isFinite(c.in)&&Number.isFinite(c.out)&&c.start>=0&&c.in>=0&&c.out>c.in&&validNested(c.compound.doc,depth+1))));
}

/** v1 clip IDs already point to the equivalent default tracks; no media IDs change. */
export function parseProject(raw: string, legacy = false): Saved | null {
  try {
    const p = JSON.parse(raw) as Saved;
    if (!p || !p.doc || !Array.isArray(p.doc.clips) || !Array.isArray(p.media)) return null;
    const tracks = legacy ? initialTracks() : p.doc.tracks;
    if (!validTracks(tracks)) return null;
    const ids = new Set(tracks.map((t) => t.id));
    if (p.doc.clips.some((c) => !ids.has(c.track)) || !validNested({...p.doc,tracks})) return null;
    return { ...p, doc: { ...p.doc, tracks }, media: p.media.map((m) => ({ ...m, available: false })) };
  } catch {
    return null;
  }
}

export function loadProject(): Saved | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== null) return parseProject(raw);
    const old = localStorage.getItem(LEGACY_KEY);
    return old === null ? null : parseProject(old, true);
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
  localStorage.removeItem(LEGACY_KEY);
}
