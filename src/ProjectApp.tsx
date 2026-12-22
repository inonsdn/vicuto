import { useCallback, useRef, useState } from 'react';
import Editor from './App';
import { activeProject, loadProjectLibrary, makeLibrary, orphanedMedia, readProjectLibrary,
  referencedMedia, replaceProject, saveProjectLibrary, type LibraryChange, type ProjectLibrary } from './lib/projects';
import type { Saved } from './lib/storage';
import { fileStore } from './lib/fileStore';
import { mediaStore } from './lib/mediaStore';

function initialize() {
  try { return { library: loadProjectLibrary(), blocked: false, existed: readProjectLibrary() !== null }; }
  catch { return { library: makeLibrary(), blocked: true, existed: false }; }
}
export default function ProjectApp() {
  const [{ library: initial, blocked, existed }] = useState(initialize);
  const [library, setLibrary] = useState(initial);
  const current = useRef(library);
  const hasPersisted = useRef(existed);

  const change = useCallback((transform: LibraryChange) => {
    if (blocked) return false;
    try {
      // Re-read before writing, so a different project's saved changes are not overwritten.
      const stored = readProjectLibrary();
      if (!stored && hasPersisted.current) return false; // don't resurrect storage explicitly cleared elsewhere
      const durable = stored ?? current.current;
      const previous = durable.projects.some(p => p.id === current.current.activeId)
        ? { ...durable, activeId: current.current.activeId } : durable;
      const next: ProjectLibrary = transform(previous);
      if (!saveProjectLibrary(next)) return false;
      hasPersisted.current = true;
      const candidates = orphanedMedia(previous, next);
      // GC only candidates removed by this successful transaction, checking all projects.
      for (const key of candidates) {
        try {
          const persisted = readProjectLibrary();
          if (persisted && !referencedMedia(persisted).has(key)) void fileStore.remove(key);
        } catch { /* corrupt or unavailable storage: keep media */ }
      }
      if (next.activeId !== current.current.activeId) mediaStore.clear();
      current.current = next;
      setLibrary(next);
      return true;
    } catch { return false; }
  }, [blocked]);
  const save = useCallback((projectId: string, saved: Saved) =>
    change(l => {
      if (!l.projects.some(p => p.id === projectId)) throw new Error('This project has been deleted.');
      return replaceProject(l, projectId, saved);
    }), [change]);

  return <>
    {blocked && <div className="project-storage-error" role="alert">Saved project data could not be read. It has been kept unchanged; project saving is disabled.</div>}
    <Editor key={library.activeId} project={activeProject(library)} library={library} onSave={save} onLibraryChange={change} />
  </>;
}
