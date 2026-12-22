import { useRef, useState } from 'react';
import { Dialog } from './Dialog';
import { addProject, deleteProject, duplicateProject, exportProjectJSON, importProjectJSON,
  openProject, renameProject, type LibraryChange, type ProjectLibrary, type ProjectRecord } from '../lib/projects';

interface Props {
  library: ProjectLibrary;
  onChange: (change: LibraryChange) => boolean;
  onRenameActive: (name: string) => void;
  onClose: () => void;
}
function downloadProject(p: ProjectRecord) {
  const url = URL.createObjectURL(new Blob([exportProjectJSON(p)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = (p.name.trim().replace(/[^\w\- .]/g, '_') || 'project') + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function ProjectsDialog({ library, onChange, onRenameActive, onClose }: Props) {
  const file = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState('');
  const apply = (change: LibraryChange, close = false) => {
    setError('');
    if (!onChange(change)) {
      setError('Could not save the project library. Your saved projects have not been changed.');
      return false;
    }
    if (close) onClose();
    return true;
  };
  return <Dialog title="Projects" id="projects-title" onClose={onClose}>
    <div className="projects-intro">
      <button className="btn primary" onClick={() => apply(l => addProject(l), true)}>New project</button>
      <button className="btn" onClick={() => file.current?.click()}>Import JSON</button>
      <input ref={file} type="file" accept="application/json,.json" data-testid="project-import-file" hidden onChange={async e => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (!f) return;
        try {
          const raw = await f.text();
          apply(l => importProjectJSON(l, raw), true);
        } catch (err) { setError((err as Error).message || 'Unable to read this project.'); }
      }} />
    </div>
    <p className="sub">Projects are saved in this browser. JSON backups contain your edits and source references, not the media files themselves.</p>
    {error && <p role="alert" className="pill warn">{error}</p>}
    <div className="project-list">
      {library.projects.slice().sort((a, b) => b.updatedAt - a.updatedAt).map(p => {
        const active = p.id === library.activeId;
        return <div className={'project-item' + (active ? ' active' : '')} key={p.id} data-testid="project-item">
          <div className="project-info">
            {editing === p.id ? <form className="project-name-row" onSubmit={e => {
              e.preventDefault();
              if (apply(l => renameProject(l, p.id, name))) {
                if (active) onRenameActive(name.trim() || 'Untitled project');
                setEditing(null);
              }
            }}>
              <input aria-label="New project name" value={name} onChange={e => setName(e.target.value)} autoFocus />
              <button className="btn" type="submit">Save name</button>
              <button className="btn" type="button" onClick={() => setEditing(null)}>Cancel</button>
            </form> : <strong>{p.name}</strong>}
            <span className="sub">{active ? 'Open · ' : ''}{p.doc.clips.length} clips · {p.media.length} sources</span>
          </div>
          {confirm === p.id ? <div className="project-actions">
            <span>Delete this project?</span>
            <button className="btn" onClick={() => { if (apply(l => deleteProject(l, p.id), active)) setConfirm(null); }}>Confirm delete</button>
            <button className="btn" onClick={() => setConfirm(null)}>Cancel</button>
          </div> : <div className="project-actions">
            {!active && <button className="btn" onClick={() => apply(l => openProject(l, p.id), true)}>Open</button>}
            <button className="btn" onClick={() => { setEditing(p.id); setName(p.name); }}>Rename</button>
            <button className="btn" onClick={() => apply(l => duplicateProject(l, p.id), true)}>Duplicate</button>
            <button className="btn" onClick={() => downloadProject(p)}>Export JSON</button>
            <button className="btn" onClick={() => setConfirm(p.id)}>Delete</button>
          </div>}
        </div>;
      })}
    </div>
  </Dialog>;
}
