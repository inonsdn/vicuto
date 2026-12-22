import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import type { Clip, Doc, MediaItem, TrackId, TrackKind } from './types';
import { initialTracks } from './types';
import { historyReducer } from './state/history';
import {
  addClip,
  audibleClips,
  getTrack,
  isLocked,
  visualClips,
  clampToSource,
  clipEnd,
  clipSpeed,
  isFrozen,
  isReversed,
  hasRamp,
  insertFreezeFrame,
  setSpeedRamp,
  toggleReverse,
  setClipSpeed,
  clipsAt,
  makeRange,
  pasteClip,
  removeClip,
  removeRange,
  addText,
  updateText,
  type Cut,
  setLength,
  splitClip,
  timelineLength,
  topVideoAt,
  trimEnd,
  trimStart,
  updateClip,
  usage,
} from './lib/timeline';
import { ensureAudio, guessKind, probeFile } from './lib/media';
import { mediaStore } from './lib/mediaStore';
import { importAudioFromUrl } from './lib/urlAudio';
import { loadProject, saveProject } from './lib/storage';
import { fileStore } from './lib/fileStore';
import { fmtTC } from './lib/time';
import { PreviewEngine } from './engine/preview';
import { SourceBin } from './components/SourceBin';
import { Inspector } from './components/Inspector';
import { PreviewOverlay } from './components/PreviewOverlay';
import { isDefaultTf, tfOf } from './engine/compose';
import { Timeline } from './components/Timeline';
import { AudioUrlDialog } from './components/AudioUrlDialog';
import { ExportDialog } from './components/ExportDialog';
import { ProjectSettingsDialog } from './components/ProjectSettingsDialog';
import { DEFAULT_PROJECT_SETTINGS, previewSize, settingsOf } from './lib/projectSettings';
import { IBack, IDownload, IFwd, ILogo, IPause, IPlay, IRedo, IToStart, IUndo, IWarn } from './components/Icons';

/** Zoom levels in percent; 100 % = 14 px per second. */
const ZOOM_PCT = [1, 2, 3, 5, 7, 10, 15, 20, 30, 50, 75, 100, 150, 200, 300, 400, 600, 800, 1200, 1600];
const BASE_ZOOM = 14;
const ZOOMS = ZOOM_PCT.map((p) => (p / 100) * BASE_ZOOM);
const EMPTY: Doc = { tracks: initialTracks(), clips: [], length: 60, range: null, settings: { ...DEFAULT_PROJECT_SETTINGS } };

interface Toast {
  id: number;
  text: string;
  error?: boolean;
}

const saved = loadProject();
let restoreStarted = false;

export default function App() {
  const [hist, dispatch] = useReducer(historyReducer, { doc: saved?.doc ?? EMPTY, past: [], future: [] });
  const doc = hist.doc;
  const projectSettings = useMemo(() => settingsOf(doc.settings), [doc.settings]);
  const { w: previewW, h: previewH } = previewSize(projectSettings);
  const [media, setMedia] = useState<MediaItem[]>(saved?.media ?? []);
  const [name, setName] = useState(saved?.name ?? 'Untitled project');
  const [selected, setSelected] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [shuttleRate, setShuttleRate] = useState(1);
  const [zoomI, setZoomI] = useState(ZOOMS.indexOf(BASE_ZOOM));
  const [snapOn, setSnapOn] = useState(true);
  const [dialog, setDialog] = useState<'audio' | 'export' | 'settings' | null>(null);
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
    e.onEnded = () => { setPlaying(false); setShuttleRate(1); };
    engine.current = e;
    return () => e.destroy();
  }, []);
  useEffect(() => {
    engine.current?.setData(doc.clips, media, length, doc.tracks, projectSettings);
  }, [doc.clips, doc.tracks, media, length, mediaVersion, projectSettings]);

  const seek = useCallback(
    (t: number) => {
      const c = Math.max(0, Math.min(length, t));
      setPlayhead(c);
      engine.current?.seek(c);
    },
    [length],
  );
  const pause = useCallback(() => {
    const e = engine.current;
    if (e?.isPlaying || e?.isStarting) setPlayhead(e.pause());
    setPlaying(false);
    setShuttleRate(1);
  }, []);
  const togglePlay = useCallback(async () => {
    const e = engine.current;
    if (!e) return;
    if (e.isPlaying || e.isStarting) pause();
    else {
      setPlaying(true);
      setShuttleRate(1);
      await e.play(playhead);
      if (!e.isPlaying && !e.isStarting) setPlaying(false);
    }
  }, [playhead, pause]);
  const stepFrame = useCallback((direction: -1 | 1, wholeSecond: boolean) => {
    const now = engine.current?.isPlaying ? engine.current.currentTime() : playhead;
    pause();
    const fps = projectSettings.fps;
    const t = wholeSecond ? now + direction : (direction < 0 ? Math.ceil(now * fps - 1e-7) - 1 : Math.floor(now * fps + 1e-7) + 1) / fps;
    seek(t);
  }, [playhead, pause, seek, projectSettings.fps]);
  const shuttle = useCallback(async (direction: -1 | 1) => {
    const e = engine.current;
    if (!e) return;
    const active = e.isPlaying || e.isStarting;
    const previous = active ? e.playbackSpeed : 0;
    const rate = direction * (Math.sign(previous) === direction ? Math.min(4, Math.abs(previous) * 2) : 1);
    const from = active ? e.pause() : playhead;
    setPlaying(true);
    setShuttleRate(rate);
    await e.play(from, rate);
    if (!e.isPlaying && !e.isStarting) setPlaying(false);
  }, [playhead]);

  // ---- persistence ----
  useEffect(() => {
    const id = setTimeout(() => setSaveOk(saveProject({ name, doc, media })), 400);
    return () => clearTimeout(id);
  }, [name, doc, media]);

  /** Keeps a file in browser storage so it is still there after a reload. */
  const keepFile = useCallback(
    (item: MediaItem, file: File) => {
      fileStore.save(item.id, file).catch(() =>
        toast(`Not enough browser storage to keep ${item.name} after a reload. Free some space or use smaller files.`, true),
      );
    },
    [toast],
  );

  const redownload = (m: MediaItem) =>
      importAudioFromUrl(m.sourceUrl!, () => {})
        .then((file) => probeFile(file, { id: m.id, sourceUrl: m.sourceUrl, meta: m.meta }))
        .then(({ item }) => {
          const it = { ...item, name: m.name };
          setMedia((ms) => ms.map((x) => (x.id === m.id ? it : x)));
          ensureAudio(it);
          keepFile(it, mediaStore.get(it.id)!.file);
        })
        .catch(() => {
          setMedia((ms) => ms.map((x) => (x.id === m.id ? { ...x, sourceUrl: undefined } : x)));
          toast(`Could not download ${m.name} again. Use Find file to pick it.`, true);
        });

  // after a reload: load files back from browser storage; fetch URL audio again if it isn't stored
  useEffect(() => {
    if (restoreStarted) return;
    restoreStarted = true;
    const list = saved?.media ?? [];
    fileStore.prune(new Set(list.map((m) => m.id)));
    if (!list.length) return;
    const restore = async (m: MediaItem) => {
      try {
        const f = await fileStore.load(m.id, m.name, m.mime ?? '');
        if (f) {
          const { item } = await probeFile(f, { id: m.id, sourceUrl: m.sourceUrl, meta: m.meta });
          setMedia((ms) => ms.map((x) => (x.id === m.id ? item : x)));
          ensureAudio(item);
          return;
        }
      } catch {
        /* fall through */
      }
      if (m.sourceUrl) await redownload(m);
    };
    Promise.all(list.map((m) => restore(m).finally(() => setBusy((b) => b - 1))));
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
          const { item } = await probeFile(f, missing ? { id: missing.id } : {});
          keepFile(item, f);
          if (missing) setMedia((ms) => ms.map((x) => (x.id === missing.id ? item : x)));
          else setMedia((ms) => [...ms, item]);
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
      try {
        const kind = guessKind(f);
        if (kind && kind !== m.kind) {
          toast(`${f.name} is ${kind}, but ${m.name} was a ${m.kind}.`, true);
          return;
        }
        const { item } = await probeFile(f, { id: m.id });
        keepFile(item, f);
        if (Math.abs(item.duration - m.duration) > 0.5) toast(`${f.name} has a different length than ${m.name}. Clips were fitted to the new file.`);
        setMedia((ms) => ms.map((x) => (x.id === m.id ? item : x)));
        if (item.duration < m.duration) {
          const fitted = clampToSource(doc, m.id, item.duration);
          if (fitted !== doc) commit(fitted);
        }
        ensureAudio(item);
      } catch (e) {
        toast((e as Error).message, true);
      }
    },
    [toast, doc, commit, keepFile],
  );

  const addToTimeline = useCallback(
    (m: MediaItem, track?: TrackId, at?: number) => {
      if (!m.available) return;
      try {
        const r = addClip(doc, m, track, at);
        const grew = timelineLength(r.doc) > length;
        commit(r.doc);
        setSelected(r.id);
        if (grew) toast(`Timeline extended to fit ${m.name}.`);
      } catch (e) {
        toast((e as Error).message, true);
      }
    },
    [doc, length, commit, toast],
  );

  // ---- clip actions ----
  const selClip = doc.clips.find((c) => c.id === selected) ?? null;
  const split = useCallback(() => {
    if (!selected) return;
    const r = splitClip(doc, selected, playhead);
    if (r.rightId) {
      commit(r.doc);
      setSelected(r.rightId);
    }
  }, [doc, selected, playhead, commit]);
  const [tool, setTool] = useState<'select' | 'range'>('select');
  const [cut, setCut] = useState<Cut | null>(null);
  const remove = useCallback(() => {
    if (cut) {
      const next = removeRange(doc, cut.tracks, cut.a, cut.b);
      if (next !== doc) commit(next);
      else toast('Nothing to remove in that part.');
      setCut(null);
      setSelected(null);
      return;
    }
    if (!selected) return;
    const next = removeClip(doc, selected);
    if (next === doc) return;
    commit(next);
    setSelected(null);
  }, [doc, selected, cut, commit, toast]);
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
  }, [doc, playhead, selClip, mediaMap, length, commit, toast]);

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
  }, [doc, playhead, commit, toast]);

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
      } else if (!mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        stepFrame(e.key === 'ArrowLeft' ? -1 : 1, e.shiftKey);
      } else if (!mod && ['j', 'k', 'l'].includes(k)) {
        e.preventDefault();
        if (e.repeat) return;
        if (k === 'k') pause();
        else void shuttle(k === 'j' ? -1 : 1);
      } else if (!mod && k === 's') {
        split();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selected || cut) {
          e.preventDefault();
          remove();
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
  }, [dialog, copy, paste, split, remove, selected, cut, addTextAt, setIn, setOut, seek, length, togglePlay, importFiles, toast, pause, shuttle, stepFrame]);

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
      importFiles([...(e.dataTransfer?.files ?? [])]);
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
  }, [importFiles]);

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
          onRelink={relink}
          onRemove={(m) => {
            setMedia((ms) => ms.filter((x) => x.id !== m.id));
            mediaStore.delete(m.id);
            fileStore.remove(m.id);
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
            <button className="playbtn" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space); J/K/L shuttle">
              {playing ? <IPause size={18} /> : <IPlay size={18} />}
            </button>
            {playing && shuttleRate !== 1 && <span className="tc" aria-label="Shuttle rate">{shuttleRate < 0 ? '−' : ''}{Math.abs(shuttleRate)}×</span>}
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
          onTrimIn={(d) => selClip && commit(trimStart(doc, selClip.id, selClip.start + d / (hasRamp(selClip) || isReversed(selClip) || isFrozen(selClip) ? 1 : clipSpeed(selClip)), mediaMap.get(selClip.mediaId)?.duration))}
          onTrimOut={(d) => selClip && commit(trimEnd(doc, selClip.id, clipEnd(selClip) + d / (hasRamp(selClip) || isReversed(selClip) || isFrozen(selClip) ? 1 : clipSpeed(selClip)), mediaMap.get(selClip.mediaId)?.duration ?? selClip.out))}
          onSpeed={(rate) => selClip && commit(setClipSpeed(doc, selClip.id, rate))}
          onRamp={(from, to) => selClip && commit(setSpeedRamp(doc, selClip.id, from, to))}
          onReverse={() => selClip && commit(toggleReverse(doc, selClip.id))}
          freezeAllowed={!!selClip && playhead >= selClip.start && playhead < clipEnd(selClip)}
          onFreeze={() => {
            if (!selClip) return;
            const result = insertFreezeFrame(doc, selClip.id, playhead);
            if (result.id) { commit(result.doc); setSelected(result.id); }
          }}
          onVolume={(db, done) => {
            if (!selClip || isLocked(doc, selClip.track)) return;
            const base = volBase.current ?? doc;
            volBase.current = base;
            const next = updateClip(base, selClip.id, { volumeDb: db, muted: false });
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
            const next = updateText(base, selClip.id, patch);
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
            const c = base.clips.find((x) => x.id === selClip.id);
            const tf = patch && c ? { ...tfOf(c.tf), ...patch } : undefined;
            const nextTf = tf && !isDefaultTf(tf) ? tf : undefined;
            const next = JSON.stringify(nextTf) === JSON.stringify(c?.tf) ? base : updateClip(base, selClip.id, { tf: nextTf });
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
        playhead={playhead}
        pps={pps}
        zoomLabel={`${ZOOM_PCT[zoomI]}%`}
        snapOn={snapOn}
        onSelect={setSelected}
        onLive={live}
        onCommit={commit}
        onSeek={seek}
        onDropMedia={(m, track, t) => addToTimeline(m, track, t)}
        onSplit={split}
        onRemove={remove}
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
          if (t === 'select') setCut(null);
        }}
        cut={cut}
        onCut={(c) => {
          setCut(c);
          if (c) setSelected(null);
        }}
        onZoom={(dir) => setZoomI((i) => Math.max(0, Math.min(ZOOMS.length - 1, i + dir)))}
      />

      {dialog === 'audio' && (
        <AudioUrlDialog
          onClose={() => setDialog(null)}
          onImported={async (file, url) => {
            const { item } = await probeFile(file, { sourceUrl: url, meta: 'WAV · from URL' });
            keepFile(item, file);
            setMedia((ms) => [...ms, item]);
            setHighlight(item.id);
            ensureAudio(item);
            return item;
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
        <ExportDialog clips={doc.clips} tracks={doc.tracks} media={media} length={length} range={doc.range} projectName={name} settings={projectSettings} onClose={() => setDialog(null)} />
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
