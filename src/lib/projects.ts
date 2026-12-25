import { initialTracks, type MediaItem } from '../types';
import { parseProject, type Saved } from './storage';
import { settingsOf } from './projectSettings';

export const PROJECT_LIBRARY_KEY = 'cutline.projects.v1';
const LEGACY_KEYS = ['cutline.project.v3', 'cutline.project.v2', 'cutline.project.v1'] as const;
export interface ProjectRecord extends Saved { id: string; updatedAt: number }
export interface ProjectLibrary { activeId: string; projects: ProjectRecord[] }
export type LibraryChange = (library: ProjectLibrary) => ProjectLibrary;
const id = () => crypto.randomUUID();
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const nameOf = (name: string) => name.trim() || 'Untitled project';
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Keep optional fields (settings, keyframes, etc.) intact while checking the core format. */
function validatedProject(value: unknown, legacy = false): Saved {
  const p = parseProject(JSON.stringify(value), legacy);
  if (!p || typeof p.name !== 'string' || !finite(p.doc.length) || p.doc.length <= 0
    || (p.doc.range !== null && (!p.doc.range || !finite(p.doc.range.a) || !finite(p.doc.range.b))))
    throw new Error('Invalid project data.');
  const ids = new Set<string>();
  for (const m of p.media) {
    if (!m || typeof m.id !== 'string' || !m.id || ids.has(m.id) ||
        typeof m.name !== 'string' || !['video', 'audio', 'image'].includes(m.kind) ||
        !finite(m.duration) || m.duration < 0 || !finite(m.size) || typeof m.meta !== 'string' ||
        typeof m.hasAudio !== 'boolean') throw new Error('Invalid source metadata.');
    ids.add(m.id);
  }
  const clips = new Set<string>();
  for (const c of p.doc.clips) {
    if (!c || typeof c.id !== 'string' || clips.has(c.id) || (!c.text && !ids.has(c.mediaId)) ||
        !finite(c.start) || c.start < 0 || !finite(c.in) || c.in < 0 || !finite(c.out) ||
        c.out <= c.in || !finite(c.volumeDb) || typeof c.muted !== 'boolean') throw new Error('Invalid timeline clip.');
    clips.add(c.id);
  }
  return p;
}
export function makeProject(name = 'Untitled project', saved?: Saved): ProjectRecord {
  const data = saved ? clone(saved) : { name, doc: { tracks: initialTracks(), clips: [], length: 60, range: null, settings: settingsOf() }, media: [] };
  return { ...data, id: id(), name: nameOf(name), updatedAt: Date.now() };
}
export function makeLibrary(project = makeProject()): ProjectLibrary {
  return { activeId: project.id, projects: [project] };
}
export function parseLibrary(raw: string): ProjectLibrary {
  const l = JSON.parse(raw) as ProjectLibrary;
  if (!l || !Array.isArray(l.projects) || !l.projects.length || typeof l.activeId !== 'string') throw new Error('Invalid project library.');
  const ids = new Set<string>();
  const projects = l.projects.map((p) => {
    if (!p || typeof p.id !== 'string' || !p.id || ids.has(p.id) || !finite(p.updatedAt)) throw new Error('Invalid project ID.');
    ids.add(p.id);
    return { ...validatedProject(p), id: p.id, updatedAt: p.updatedAt };
  });
  if (!ids.has(l.activeId)) throw new Error('Invalid active project.');
  return { activeId: l.activeId, projects };
}
export function readProjectLibrary(): ProjectLibrary | null {
  const raw = localStorage.getItem(PROJECT_LIBRARY_KEY);
  return raw === null ? null : parseLibrary(raw);
}
/** Retain the legacy key as a safety backup; never overwrite unparseable storage. */
export function loadProjectLibrary(): ProjectLibrary {
  const library = readProjectLibrary();
  if (library) return library;
  for (const key of LEGACY_KEYS) {
    const raw = localStorage.getItem(key);
    if (raw !== null) {
      const project = validatedProject(JSON.parse(raw), key === LEGACY_KEYS[2]);
      return makeLibrary(makeProject(project.name, project));
    }
  }
  return makeLibrary();
}
function portable(p: Saved): Saved {
  return { ...p, doc: { ...p.doc, settings: settingsOf(p.doc.settings) }, media: p.media.map(({ available: _available, ...m }) => ({ ...m, available: false })) };
}
export function saveProjectLibrary(library: ProjectLibrary): boolean {
  try {
    localStorage.setItem(PROJECT_LIBRARY_KEY, JSON.stringify({ ...library, projects: library.projects.map(portable) }));
    return true;
  } catch { return false; }
}
export function activeProject(library: ProjectLibrary): ProjectRecord {
  return library.projects.find((p) => p.id === library.activeId)!;
}
export function replaceProject(l: ProjectLibrary, projectId: string, saved: Saved): ProjectLibrary {
  return { ...l, projects: l.projects.map((p) => p.id === projectId ? { ...p, ...saved, id: p.id, updatedAt: Date.now() } : p) };
}
export function openProject(l: ProjectLibrary, projectId: string): ProjectLibrary {
  return l.projects.some((p) => p.id === projectId) ? { ...l, activeId: projectId } : l;
}
export function addProject(l: ProjectLibrary, project = makeProject()): ProjectLibrary {
  return { activeId: project.id, projects: [...l.projects, project] };
}
export function renameProject(l: ProjectLibrary, projectId: string, name: string): ProjectLibrary {
  return { ...l, projects: l.projects.map(p => p.id === projectId ? { ...p, name: nameOf(name), updatedAt: Date.now() } : p) };
}
export function duplicateProject(l: ProjectLibrary, projectId: string): ProjectLibrary {
  const p = l.projects.find(p => p.id === projectId);
  return p ? addProject(l, makeProject(p.name + ' copy', p)) : l;
}
export function deleteProject(l: ProjectLibrary, projectId: string): ProjectLibrary {
  const projects = l.projects.filter(p => p.id !== projectId);
  if (!projects.length) return makeLibrary();
  return { activeId: projectId === l.activeId ? projects[0].id : l.activeId, projects };
}
export function referencedMedia(l: ProjectLibrary): Set<string> {
  // Include both the bin (unused source files are intentionally retained) and timeline references.
  return new Set(l.projects.flatMap(p => [...p.media.map(m => m.id), ...p.doc.clips.map(c => c.mediaId).filter(Boolean)]));
}
export function orphanedMedia(before: ProjectLibrary, after: ProjectLibrary): string[] {
  const keep = referencedMedia(after);
  return [...referencedMedia(before)].filter(key => !keep.has(key));
}
export function exportProjectJSON(p: Saved): string {
  const { name, doc, media } = portable(p);
  return JSON.stringify({ format: 'cutline.project', version: 1, project: { name, doc, media } }, null, 2);
}
function sameSource(a: MediaItem, b: MediaItem) {
  return a.kind === b.kind && a.name === b.name && a.size === b.size && a.duration === b.duration &&
    a.mime === b.mime && a.sourceUrl === b.sourceUrl;
}
export function importProjectJSON(l: ProjectLibrary, raw: string): ProjectLibrary {
  const value = JSON.parse(raw);
  if (!value || value.format !== 'cutline.project' || value.version !== 1) throw new Error('Unsupported project JSON.');
  const p = validatedProject(value.project);
  const existing = new Map(l.projects.flatMap(p => p.media).map(m => [m.id, m]));
  const mapping = new Map<string, string>();
  const media = p.media.map(m => {
    const local = existing.get(m.id);
    const nextId = local && sameSource(local, m) ? m.id : id();
    mapping.set(m.id, nextId);
    return { ...m, id: nextId, available: false };
  });
  const doc = { ...p.doc, clips: p.doc.clips.map(c => ({ ...c, mediaId: mapping.get(c.mediaId) ?? c.mediaId })) };
  return addProject(l, makeProject(p.name, { ...p, doc, media }));
}
