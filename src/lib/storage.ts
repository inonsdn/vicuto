import type { Doc, MediaItem, Track } from '../types';
import { initialTracks } from '../types';
import { settingsOf } from './projectSettings';
import { validMarkers } from './beats';

const KEY = 'cutline.project.v3';
const PREVIOUS_KEY = 'cutline.project.v2';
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

/** v1 clip IDs already point to the equivalent default tracks; no media IDs change. */
export function parseProject(raw: string, legacy = false): Saved | null {
  try {
    const p = JSON.parse(raw) as Saved;
    if (!p || !p.doc || !Array.isArray(p.doc.clips) || !Array.isArray(p.media)) return null;
    const tracks = legacy ? initialTracks() : p.doc.tracks;
    if (!validTracks(tracks)) return null;
    const ids = new Set(tracks.map((t) => t.id));
    if (p.doc.clips.some((c) => !ids.has(c.track))) return null;
    return { ...p, doc: { ...p.doc, tracks, settings: settingsOf(p.doc.settings), ...(p.doc.markers === undefined ? {} : { markers: validMarkers(p.doc.markers) }) }, media: p.media.map((m) => ({ ...m, available: false })) };
  } catch {
    return null;
  }
}

export function loadProject(): Saved | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== null) return parseProject(raw);
    const previous = localStorage.getItem(PREVIOUS_KEY);
    if (previous !== null) return parseProject(previous);
    const old = localStorage.getItem(LEGACY_KEY);
    return old === null ? null : parseProject(old, true);
  } catch {
    return null;
  }
}

export function saveProject(s: Saved): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...s, doc: { ...s.doc, settings: settingsOf(s.doc.settings), ...(s.doc.markers === undefined ? {} : { markers: validMarkers(s.doc.markers) }) }, media: s.media.map(({ available: _a, ...m }) => m) }));
    return true;
  } catch {
    return false;
  }
}

export function clearProject() {
  localStorage.removeItem(KEY);
  localStorage.removeItem(PREVIOUS_KEY);
  localStorage.removeItem(LEGACY_KEY);
}
