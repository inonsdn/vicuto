import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import type { Clip, Doc, MediaItem, TrackId, TrackKind } from './types';
import { historyReducer } from './state/history';
import {
  addClip,
  audibleClips,
  getTrack,
  isLocked,
  visualClips,
  clipEnd,
  clipSpeed,
  clipsAt,
  makeRange,
  pasteClip,
  addText,
  type Cut,
  setLength,
  timelineLength,
  topVideoAt,
  updateClip,
  usage,
} from './lib/timeline';
import { bladeAt, closeGap, deleteSelection, dropMedia, editRange, expandSelection, linkSelection, separateAudio, setLinkedSpeed, sourceLimit, trimLinked, unlinkSelection, type DropMode, type EditTool } from './lib/editing';
import { ensureAudio, guessKind, probeFile } from './lib/media';
import { mediaStore } from './lib/mediaStore';
import { importAudioFromUrl } from './lib/urlAudio';
import type { Saved } from './lib/storage';
import type { ProjectRecord, ProjectLibrary, LibraryChange } from './lib/projects';
import { ProjectsDialog } from './components/ProjectsDialog';
import { fileStore } from './lib/fileStore';
import { fmtTC } from './lib/time';
import { clipVolumeDbAt, removeVolumeKey, setAudioFade, setClipVolumeAt, setVolumeKey, volumeKeyAt } from './lib/audioEnvelope';
import { PreviewEngine } from './engine/preview';
import { SourceBin } from './components/SourceBin';
import { Inspector } from './components/Inspector';
import { PreviewOverlay } from './components/PreviewOverlay';
import { setKeyframeEase, toggleKeyframe, updateTextAt, updateTransformAt } from './lib/keyframes';
import { Timeline } from './components/Timeline';
import { AudioUrlDialog } from './components/AudioUrlDialog';
import { DriveVideoDialog } from './components/DriveVideoDialog';
import { ExportDialog } from './components/ExportDialog';
import { ProjectSettingsDialog } from './components/ProjectSettingsDialog';
import { previewSize, settingsOf } from './lib/projectSettings';
import { IBack, IDownload, IFwd, ILogo, IPause, IPlay, IRedo, IToStart, IUndo, IWarn } from './components/Icons';

/** Zoom levels in percent; 100 % = 14 px per second. */
const ZOOM_PCT = [1, 2, 3, 5, 7, 10, 15, 20, 30, 50, 75, 100, 150, 200, 300, 400, 600, 800, 1200, 1600];
const BASE_ZOOM = 14;
const ZOOMS = ZOOM_PCT.map((p) => (p / 100) * BASE_ZOOM);

interface Toast {
  id: number;
  text: string;
  error?: boolean;
}

interface Props {
  project: ProjectRecord;
  library: ProjectLibrary;
  onSave: (id: string, record: Saved) => boolean;
  onLibraryChange: (change: LibraryChange) => boolean;
}

export default function App({ project: saved, library, onSave, onLibraryChange }: Props) {
  const [hist, dispatch] = useReducer(historyReducer, { doc: saved.doc, past: [], future: [] });
  const doc = hist.doc;
  const projectSettings = useMemo(() => settingsOf(doc.settings), [doc.settings]);
  const { w: previewW, h: previewH } = previewSize(projectSettings);
  const [media, setMedia] = useState<MediaItem[]>(saved?.media ?? []);
  const [name, setName] = useState(saved?.name ?? 'Untitled project');
  const [selection,setSelection]=useState<string[]>([]);
  const selected=selection.filter(id=>doc.clips.some(c=>c.id===id)).at(-1)??null;
  const selectedIds=useMemo(()=>expandSelection(doc,selection),[doc,selection]);
  const setSelected=useCallback((id:string|null)=>setSelection(id?[id]:[]),[]);
  const [dropMode,setDropMode]=useState<DropMode>('fit');
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoomI, setZoomI] = useState(ZOOMS.indexOf(BASE_ZOOM));
  const [snapOn, setSnapOn] = useState(true);
  const [dialog, setDialog] = useState<'audio' | 'drive' | 'export' | 'settings' | 'projects' | null>(null);
  const [busy, setBusy] = useState(saved?.media.length ?? 0); // files being restored count as busy
  const [highlight, setHighlight] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [saveOk, setSaveOk] = useState(true);
  const [fileDrag, setFileDrag] = useState(false);
  const clipboard = useRef<{ clip: Clip; kind: TrackKind } | null>(null);
  const volBase = useRef<Doc | null>(null);
  const tfBase = useRef<Doc | null>(null);
  const textBase = useRef<Doc | null>(null);
  const pendingTextFocus = useRef<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engine = useRef<PreviewEngine | null>(null);
  const mediaVersion = useSyncExternalStore(mediaStore.subscribe, mediaStore.version);

  const length = timelineLength(doc);
  // Focus only a newly created text clip, when its inspector actually exists.
  // A timeout races with user keystrokes on a busy browser.
  useLayoutEffect(() => {
    if (!selected || pendingTextFocus.current !== selected) return;
    pendingTextFocus.current = null;
    const textarea = document.getElementById('tx-content') as HTMLTextAreaElement | null;
    textarea?.focus();
    textarea?.select();
  }, [selected]);
  // a volume drag that never finished must not leak into the next edit
  useEffect(() => {
    volBase.current = null;
    tfBase.current = null;
    textBase.current = null;
  }, [selected, hist.past.length, hist.future.length, doc.tracks]);
  const mediaMap = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const used = useMemo(() => usage(doc.clips), [doc.clips]);
  const pps = ZOOMS[zoomI];

  const toast = useCallback((text: string, error = false) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, text, error }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), error ? 9000 : 4000);
  }, []);

  const commit = useCallback((d: Doc, base?: Doc) => dispatch({ type: 'commit', doc: d, base }), []);
  const live = useCallback((d: Doc) => dispatch({ type: 'live', doc: d }), []);

  // ---- preview engine ----
  useEffect(() => {
    const e = new PreviewEngine(canvasRef.current!);
    e.onTime = (t) => setPlayhead(t);
    e.onEnded = () => setPlaying(false);
    engine.current = e;
    return () => e.destroy();
  }, []);
  useEffect(() => {
    engine.current?.setData(doc.clips, media, length, doc.tracks, projectSettings, doc.transitions);
  }, [doc.clips, doc.tracks, doc.transitions, media, length, mediaVersion, projectSettings]);

  const seek = useCallback(
    (t: number) => {
      const c = Math.max(0, Math.min(length, t));
      setPlayhead(c);
      engine.current?.seek(c);
    },
    [length],
  );
  const togglePlay = useCallback(async () => {
    const e = engine.current;
    if (!e) return;
    if (e.isPlaying || e.isStarting) {
      setPlayhead(e.pause());
      setPlaying(false);
    } else {
      setPlaying(true);
      await e.play(playhead);
      if (!e.isPlaying) setPlaying(false);
    }
  }, [playhead]);

  // ---- persistence ----
  useEffect(() => {
    const save = () => setSaveOk(onSave(saved.id, { name, doc, media }));
    const id = setTimeout(save, 400);
    window.addEventListener('pagehide', save);
    return () => {
      clearTimeout(id);
      window.removeEventListener('pagehide', save);
    };
  }, [name, doc, media, saved.id, onSave]);

  /** Keeps a file in browser storage so it is still there after a reload. */
  const keepFile = useCallback(
    async (item: MediaItem, file: File) => {
      try {
        await fileStore.save(item.id, file);
      } catch {
        toast(`Not enough browser storage to keep ${item.name} after a reload. Free some space or use smaller files.`, true);
      }
    },
    [toast],
  );

  // Rehydrate only this project; the project library owns durable media GC.
  useEffect(() => {
    let cancelled = false;
    const restore = async (m: MediaItem) => {
      try {
        const f = await fileStore.load(m.id, m.name, m.mime ?? '');
        if (cancelled) return;
        if (f) {
          const { item } = await probeFile(f, { id: m.id, sourceUrl: m.sourceUrl, meta: m.meta });
          if (cancelled) return;
          setMedia((ms) => ms.map((x) => (x.id === m.id ? item : x)));
          ensureAudio(item);
          return;
        }
      } catch {
        // If local storage failed, try the original audio URL.
      }
      if (cancelled || !m.sourceUrl) return;
      try {
        const f = await importAudioFromUrl(m.sourceUrl, () => {});
        if (cancelled) return;
        const { item } = await probeFile(f, { id: m.id, sourceUrl: m.sourceUrl, meta: m.meta });
        if (cancelled) return;
        const it = { ...item, name: m.name };
        await keepFile(it, f);
        if (cancelled) return;
        setMedia((ms) => ms.map((x) => (x.id === m.id ? it : x)));
        ensureAudio(it);
      } catch {
        if (cancelled) return;
        setMedia((ms) => ms.map((x) => (x.id === m.id ? { ...x, sourceUrl: undefined } : x)));
        toast(`Could not download ${m.name} again. Use Find file to pick it.`, true);
      }
    };
    void Promise.all(saved.media.map((m) => restore(m).finally(() => {
      if (!cancelled) setBusy((b) => b - 1);
    })));
    return () => { cancelled = true; };
    // Restoration runs once per keyed project mount, not on autosave.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- import ----
  const importFiles = useCallback(
    async (files: File[]) => {
      const ok = files.filter((f) => guessKind(f));
      const bad = files.filter((f) => !guessKind(f));
      if (bad.length) toast(`Skipped ${bad.map((f) => f.name).join(', ')}: not a supported video, audio or image file.`, true);
      if (!ok.length) return [];
      setBusy((b) => b + ok.length);
      const added: MediaItem[] = [];
      for (const f of ok) {
        try {
          // a file that matches a missing item (same name and size) relinks it
          const missing = media.find((m) => !m.available && m.name === f.name && m.size === f.size && m.kind === guessKind(f));
          const { item } = await probeFile(f);
          await keepFile(item, f);
          if (missing && missing.kind === item.kind) {
            // A replacement is copy-on-write: other projects may use this source ID.
            setMedia((ms) => ms.map((x) => (x.id === missing.id ? item : x)));
            dispatch({ type: 'replace-source', from: missing.id, to: item.id, duration: item.kind === 'image' ? Infinity : item.duration });
            if (clipboard.current?.clip.mediaId === missing.id) clipboard.current = null;
          } else setMedia((ms) => [...ms, item]);
          added.push(item);
          setHighlight(item.id);
          ensureAudio(item);
        } catch (e) {
          toast((e as Error).message, true);
        } finally {
          setBusy((b) => b - 1);
        }
      }
      return added;
    },
    [media, toast, keepFile],
  );

  const relink = useCallback(
    async (m: MediaItem, f: File) => {
      setBusy((b) => b + 1);
      try {
        const kind = guessKind(f);
        if (kind && kind !== m.kind) {
          toast(`${f.name} is ${kind === 'video' ? 'a video' : kind === 'image' ? 'an image' : 'audio'}, but ${m.name} was ${m.kind === 'video' ? 'a video' : m.kind === 'image' ? 'an image' : 'audio'}.`, true);
          return;
        }
        const { item } = await probeFile(f);
        if (Math.abs(item.duration - m.duration) > 0.5) toast(`${f.name} has a different length than ${m.name}. Clips were fitted to the new file.`);
        await keepFile(item, f);
        setMedia((ms) => ms.map((x) => (x.id === m.id ? item : x)));
        dispatch({ type: 'replace-source', from: m.id, to: item.id, duration: item.kind === 'image' ? Infinity : item.duration });
        if (clipboard.current?.clip.mediaId === m.id) clipboard.current = null;
        mediaStore.delete(m.id);
        ensureAudio(item);
      } catch (e) {
        toast((e as Error).message, true);
      } finally {
        setBusy((b) => b - 1);
      }
    },
    [toast, keepFile],
  );

  const addToTimeline = useCallback(
    (m: MediaItem, track?: TrackId, at?: number) => {
      if (!m.available) return;
      try {
        const r = track && at !== undefined ? dropMedia(doc,m,track,at,dropMode) : addClip(doc,m,track,at);
        const grew = timelineLength(r.doc) > length;
        commit(r.doc);
        setSelected(r.id);
        if (grew) toast(`Timeline extended to fit ${m.name}.`);
      } catch (e) {
        toast((e as Error).message, true);
      }
    },
    [doc, length, commit, toast, dropMode, setSelected],
  );

  // ---- clip actions ----
  const selClip = doc.clips.find((c) => c.id === selected) ?? null;
  const split=useCallback((all=false)=>{
    const r=bladeAt(doc,playhead,all||!selectedIds.length?undefined:selectedIds);
    if(r.doc!==doc){commit(r.doc);setSelection(r.rightIds);}
  },[doc,playhead,selectedIds,commit]);
  const [tool,setTool]=useState<EditTool>('select');
  const [cut,setCut]=useState<Cut|null>(null);
  const remove=useCallback((ripple=false)=>{
    const next=cut?editRange(doc,cut.tracks,cut.a,cut.b,ripple):deleteSelection(doc,selectedIds,ripple);
    if(next===doc){toast('Nothing removed. Unlock tracks or unlink clips if the edit would break sync.');return;}
    commit(next);setCut(null);setSelection([]);
  },[doc,cut,selectedIds,commit,toast]);
  const closeSelectedGap=useCallback(()=>{
    if(!selected)return;
    const next=closeGap(doc,selected);
    if(next!==doc)commit(next);else toast('No gap, or closing it would break a linked pair.');
  },[doc,selected,commit,toast]);
  const copy = useCallback(() => {
    const kind = selClip && getTrack(doc, selClip.track)?.kind;
    if (selClip && kind) {
      clipboard.current = { clip: selClip, kind };
      toast('Clip copied. Press Ctrl+V to paste it at the playhead.');
    }
  }, [doc, selClip, toast]);
  const paste = useCallback(() => {
    const item = clipboard.current;
    if (!item || (!item.clip.text && !mediaMap.has(item.clip.mediaId))) return;
    const { clip: c, kind } = item;
    const track = selClip && getTrack(doc, selClip.track)?.kind === kind ? selClip.track : c.track;
    try {
      const r = pasteClip(doc, c, playhead, track, kind);
      const grew = timelineLength(r.doc) > length;
      commit(r.doc);
      setSelected(r.id);
      if (grew) toast('Timeline extended to fit the pasted clip.');
    } catch (e) {
      toast((e as Error).message, true);
    }
  }, [doc, playhead, selClip, mediaMap, length, commit, toast, setSelected]);

  const addTextAt = useCallback(() => {
    try {
      const r = addText(doc, playhead);
      pendingTextFocus.current = r.id;
      commit(r.doc);
      setSelected(r.id);
    } catch (e) {
      toast((e as Error).message, true);
      return;
    }
    setTool('select');
    setCut(null);
  }, [doc, playhead, commit, toast, setSelected]);

  const setIn = useCallback(() => {
    const b = doc.range?.b ?? length;
    commit({ ...doc, range: makeRange(playhead, b > playhead ? b : length, length) });
  }, [doc, playhead, length, commit]);
  const setOut = useCallback(() => {
    const a = doc.range?.a ?? 0;
    commit({ ...doc, range: makeRange(a < playhead ? a : 0, playhead, length) });
  }, [doc, playhead, length, commit]);

  // ---- keyboard & paste ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog) return;
      const tgt = e.target as HTMLElement;
      if (tgt.closest('input, textarea, select, [contenteditable]')) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? 'redo' : 'undo' });
      } else if (mod && k === 'y') {
        e.preventDefault();
        dispatch({ type: 'redo' });
      } else if (mod && k === 'c') {
        copy();
      } else if (e.key === ' ') {
        // real buttons handle Space themselves; timeline clips and the ruler don't
        if (tgt.closest('button') && !tgt.closest('[data-clip-id]')) return;
        e.preventDefault();
        togglePlay();
      } else if ((mod && k === 'b') || (!mod && k === 's')) {
        e.preventDefault();
        split(true);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selected || cut) {
          e.preventDefault();
          remove(e.shiftKey);
        }
      } else if (!mod && k === 'i') setIn();
      else if (!mod && k === 'o') setOut();
      else if (e.key === 'Home') seek(0);
      else if (e.key === 'End') seek(length);
      else if (!mod && k === 'r') setTool('range');
      else if (!mod && k === 't') {
        e.preventDefault();
        addTextAt();
      }
      else if (!mod && k === 'a') {
        setTool('select');
        setCut(null);
      } else if (e.key === 'Escape') {
        setSelected(null);
        setCut(null);
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      if (dialog) return;
      if ((e.target as HTMLElement).closest?.('input, textarea')) return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) {
        e.preventDefault();
        importFiles(files).then((added) => {
          if (added.length) toast(`Pasted ${added.length} ${added.length === 1 ? 'file' : 'files'} into the source bin.`);
        });
      } else if (clipboard.current) {
        e.preventDefault();
        paste();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('paste', onPaste);
    };
  }, [dialog, copy, paste, split, remove, selected, cut, addTextAt, setIn, setOut, seek, length, togglePlay, importFiles, toast, setSelected]);

  // drop files anywhere on the page
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setFileDrag(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setFileDrag(false);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      depth = 0;
      setFileDrag(false);
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (!dialog) importFiles([...(e.dataTransfer?.files ?? [])]);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [importFiles, dialog]);

  // ---- preview info ----
  const top = topVideoAt(doc, playhead);
  const visible = clipsAt(visualClips(doc.clips, doc.tracks), playhead);
  const sounding = clipsAt(audibleClips(doc.clips, doc.tracks), playhead)
    .filter((c) => mediaMap.get(c.mediaId)?.hasAudio && mediaMap.get(c.mediaId)?.available)
    .map((c) => mediaMap.get(c.mediaId)!.name);
  const missingCount = busy > 0 ? 0 : media.filter((m) => !m.available && !m.sourceUrl).length;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <ILogo size={22} />
          Cutline
        </div>
        <button className="btn" disabled={busy > 0} onClick={() => {
          if (engine.current?.isPlaying) togglePlay();
          const ok = onSave(saved.id, { name, doc, media });
          setSaveOk(ok);
          if (ok) setDialog('projects');
          else toast('Could not save this project. Resolve browser storage issues before switching.', true);
        }}>Projects</button>
        <input className="projname" value={name} onChange={(e) => setName(e.target.value)} aria-label="Project name" />
        {saveOk ? (
          <span className="pill" title="The timeline is saved in this browser. Video, audio and image files are not uploaded anywhere.">
            Saved in this browser
          </span>
        ) : (
          <span className="pill warn">Could not save (browser storage full)</span>
        )}
        {missingCount > 0 && (
          <span className="pill warn" title="Browsers cannot keep video files after a reload. Use Find file in the source bin.">
            <IWarn size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
            {missingCount} {missingCount === 1 ? 'file needs' : 'files need'} re-importing
          </span>
        )}
        <div className="grow" />
        <button className="btn" onClick={() => {
          if (engine.current?.isPlaying || engine.current?.isStarting) {
            setPlayhead(engine.current.pause());
            setPlaying(false);
          }
          setDialog('settings');
        }}>Project settings</button>
        <button className="btn icon" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!hist.past.length} onClick={() => dispatch({ type: 'undo' })}>
          <IUndo />
        </button>
        <button className="btn icon" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!hist.future.length} onClick={() => dispatch({ type: 'redo' })}>
          <IRedo />
        </button>
        <button
          className="btn primary"
          style={{ height: 36, padding: '0 16px' }}
          onClick={() => {
            if (engine.current?.isPlaying) togglePlay();
            setDialog('export');
          }}
          disabled={!doc.clips.length}
          title={doc.clips.length ? 'Export the timeline as an MP4 file' : 'Add clips to the timeline first'}
        >
          <IDownload />
          Export MP4
        </button>
      </header>

      <div className="panels">
        <SourceBin
          media={media}
          usage={used}
          highlight={highlight}
          busy={busy}
          onFiles={importFiles}
          onAdd={(m) => addToTimeline(m)}
          onOpenUrl={() => setDialog('audio')}
          onOpenDrive={() => setDialog('drive')}
          onRelink={relink}
          onRemove={(m) => {
            setMedia((ms) => ms.filter((x) => x.id !== m.id));
            mediaStore.delete(m.id);
            dispatch({ type: 'discard-source', id: m.id });
            if (clipboard.current?.clip.mediaId === m.id) clipboard.current = null;
          }}
        />

        <section aria-label="Preview" className="preview">
          <div className="screen" style={{ aspectRatio: `${projectSettings.width} / ${projectSettings.height}`, maxWidth: Math.min(640, 480 * projectSettings.width / projectSettings.height) }}>
            <canvas ref={canvasRef} width={previewW} height={previewH} data-testid="preview-canvas" />
            <PreviewOverlay doc={doc} playhead={playhead} media={mediaMap} selected={selected} onSelect={setSelected} onLive={live} onCommit={commit} />
            {top && !mediaMap.get(top.mediaId)?.available && (
              <span className="nothing">{mediaMap.get(top.mediaId)?.name ?? 'This file'} is missing. Import it again to see it.</span>
            )}
            {!top && !visible.some((c) => c.text) && <span className="nothing">{doc.clips.length ? 'No video at the playhead' : 'Add clips to the timeline to see them here'}</span>}
            <span className="badge tc" style={{ left: 10 }}>
              {fmtTC(playhead)}
            </span>
            <span className="badge" style={{ right: 10 }}>
              {projectSettings.width}×{projectSettings.height} · {projectSettings.fps}fps
            </span>
          </div>
          <div className="transport">
            <span className="tc" style={{ fontSize: 13, minWidth: 150 }} data-testid="timecode">
              {fmtTC(playhead)} <span style={{ color: 'var(--muted)' }}>/ {fmtTC(length)}</span>
            </span>
            <div className="grow" />
            <button className="btn icon" onClick={() => seek(0)} aria-label="Go to start">
              <IToStart />
            </button>
            <button className="btn icon" onClick={() => seek(playhead - 1)} aria-label="Back 1 second">
              <IBack />
            </button>
            <button className="playbtn" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)">
              {playing ? <IPause size={18} /> : <IPlay size={18} />}
            </button>
            <button className="btn icon" onClick={() => seek(playhead + 1)} aria-label="Forward 1 second">
              <IFwd />
            </button>
            <div className="grow" />
            <span className="sub ellip" style={{ fontSize: 12, minWidth: 150, maxWidth: 220, textAlign: 'right' }} title={sounding.join(', ')}>
              {sounding.length ? `Sound: ${sounding.join(', ')}` : 'No sound at the playhead'}
            </span>
          </div>
        </section>

        <Inspector
          clip={selClip}
          track={selClip ? getTrack(doc, selClip.track) : undefined}
          media={selClip ? (mediaMap.get(selClip.mediaId) ?? null) : null}
          playhead={playhead}
          onKeyframe={() => selClip && commit(toggleKeyframe(doc, selClip.id, playhead))}
          onKeyframeEase={(ease) => selClip && commit(setKeyframeEase(doc, selClip.id, playhead, ease))}
          onSeek={seek}
          onFade={(edge, seconds) => selClip && commit(setAudioFade(doc, selClip.id, edge, seconds))}
          onVolumeKey={() => {
            if (!selClip) return;
            commit(volumeKeyAt(selClip, playhead)
              ? removeVolumeKey(doc, selClip.id, playhead)
              : setVolumeKey(doc, selClip.id, playhead, clipVolumeDbAt(selClip, playhead)));
          }}
          onTrimIn={(d) => selClip && commit(trimLinked(doc,selClip.id,'l',selClip.start+d/clipSpeed(selClip),c=>sourceLimit(c,mediaMap)))}
          onTrimOut={(d) => selClip && commit(trimLinked(doc,selClip.id,'r',clipEnd(selClip)+d/clipSpeed(selClip),c=>sourceLimit(c,mediaMap)))}
          onSpeed={rate=>{if(!selClip)return;const next=setLinkedSpeed(doc,selClip.id,rate);if(next===doc&&Math.abs(rate-clipSpeed(selClip))>1e-8)toast('Unlock or unlink clips before changing speed if the edit would break synchronization.');commit(next);}}
          onVolume={(db, done) => {
            if (!selClip || isLocked(doc, selClip.track)) return;
            const base = volBase.current ?? doc;
            volBase.current = base;
            const next = setClipVolumeAt(base, selClip.id, playhead, db);
            if (done) {
              volBase.current = null;
              if (next !== base) commit(next, base);
            } else live(next);
          }}
          onMute={() => selClip && commit(updateClip(doc, selClip.id, { muted: !selClip.muted }))}
          onText={(patch, done) => {
            if (!selClip || isLocked(doc, selClip.track)) return;
            const base = textBase.current ?? doc;
            textBase.current = base;
            const next = updateTextAt(base, selClip.id, playhead, patch);
            if (done) {
              textBase.current = null;
              if (next !== base) commit(next, base);
              else live(base);
            } else live(next);
          }}
          onTransform={(patch, done) => {
            if (!selClip || isLocked(doc, selClip.track)) return;
            const base = tfBase.current ?? doc;
            tfBase.current = base;
            const next = updateTransformAt(base, selClip.id, playhead, patch);
            if (done) {
              tfBase.current = null;
              if (next !== base) commit(next, base);
              else live(base);
            } else live(next);
          }}
        />
      </div>

      <Timeline
        doc={doc}
        length={length}
        media={mediaMap}
        selected={selected}
        selectedIds={selectedIds}
        onSelectMany={setSelection}
        dropMode={dropMode}
        onDropMode={setDropMode}
        playhead={playhead}
        pps={pps}
        zoomLabel={`${ZOOM_PCT[zoomI]}%`}
        snapOn={snapOn}
        onSelect={setSelected}
        onLive={live}
        onCommit={commit}
        onSeek={seek}
        onDropMedia={(m, track, t) => addToTimeline(m, track, t)}
        onSplit={()=>split()}
        onBlade={()=>split(true)}
        onRemove={()=>remove()}
        onRipple={()=>remove(true)}
        onCloseGap={closeSelectedGap}
        onSeparateAudio={()=>{
          if(!selClip)return;
          const m=mediaMap.get(selClip.mediaId);if(!m)return;
          const result=separateAudio(doc,selClip.id,m);
          if(result.audioId){commit(result.doc);setSelection([result.audioId,selClip.id]);}
        }}
        onLink={()=>commit(linkSelection(doc,selectedIds))}
        onUnlink={()=>{
          const next=unlinkSelection(doc,selectedIds);
          if(next!==doc){commit(next);setSelected(selected);}
        }}
        onToggleSnap={() => setSnapOn((s) => !s)}
        onSetIn={setIn}
        onSetOut={setOut}
        onClearRange={() => commit({ ...doc, range: null })}
        onLength={(d) => {
          const next = setLength(doc, length + d);
          if (d < 0 && timelineLength(next) === length) {
            toast(doc.clips.length ? 'The timeline cannot be shorter than its clips.' : 'The timeline is at its shortest (10 seconds).');
          }
          if (next !== doc) commit(next);
        }}
        onAddText={addTextAt}
        tool={tool}
        onTool={(t) => {
          setTool(t);
          if (t !== 'range') setCut(null);
        }}
        cut={cut}
        onCut={(c) => {
          setCut(c);
          if (c) setSelected(null);
        }}
        onZoom={(dir) => setZoomI((i) => Math.max(0, Math.min(ZOOMS.length - 1, i + dir)))}
      />

      {dialog === 'projects' && (
        <ProjectsDialog library={library} onChange={onLibraryChange} onRenameActive={setName} onClose={() => setDialog(null)} />
      )}
      {dialog === 'audio' && (
        <AudioUrlDialog
          onClose={() => setDialog(null)}
          onImported={async (file, url) => {
            const { item } = await probeFile(file, { sourceUrl: url, meta: 'WAV · from URL' });
            await keepFile(item, file);
            setMedia((ms) => [...ms, item]);
            setHighlight(item.id);
            ensureAudio(item);
            return item;
          }}
          onAddToTimeline={(m) => addToTimeline(m)}
        />
      )}
      {dialog === 'drive' && (
        <DriveVideoDialog
          onClose={() => setDialog(null)}
          onImported={async (file, signal) => {
            setBusy((b) => b + 1);
            let item: MediaItem | undefined;
            try {
              signal.throwIfAborted();
              ({ item } = await probeFile(file));
              if (item.kind !== 'video' || !item.width || !item.height) throw new Error('The downloaded file does not contain a readable video track.');
              signal.throwIfAborted();
              try { await fileStore.save(item.id, file); }
              catch { throw new Error('Could not save this video to browser storage. Free some space and retry.'); }
              signal.throwIfAborted();
              const imported = item;
              setMedia((ms) => [...ms, imported]);
              setHighlight(imported.id);
              ensureAudio(imported);
              return imported;
            } catch (err) {
              if (item) {
                mediaStore.delete(item.id);
                await fileStore.remove(item.id);
              }
              throw err;
            } finally {
              setBusy((b) => b - 1);
            }
          }}
          onAddToTimeline={(m) => addToTimeline(m)}
        />
      )}
      {dialog === 'settings' && (
        <ProjectSettingsDialog settings={projectSettings} onClose={() => setDialog(null)} onApply={(next) => {
          if (JSON.stringify(next) !== JSON.stringify(projectSettings)) commit({ ...doc, settings: next });
          setDialog(null);
        }} />
      )}
      {dialog === 'export' && (
        <ExportDialog clips={doc.clips} tracks={doc.tracks} transitions={doc.transitions} media={media} length={length} range={doc.range} projectName={name} settings={projectSettings} onClose={() => setDialog(null)} />
      )}

      {fileDrag && <div className="dropall">Drop to import into the source bin</div>}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={'toast' + (t.error ? ' error' : '')} role={t.error ? 'alert' : undefined}>
            {t.error && <IWarn size={16} style={{ color: 'var(--accent-soft)', flex: '0 0 auto', marginTop: 1 }} />}
            <span>{t.text}</span>
            <button aria-label="Dismiss" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}>
              ×
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
