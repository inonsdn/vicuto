import { useEffect, useRef, useState } from 'react';
import type { Clip, MediaItem, Range, Track } from '../types';
import { estimateExportMB, exportDimensions, FORMATS, isAudioOnly, PRESETS, RES, secondsRemaining, type ExportAspect, type ExportFormat, type Quality, type Res } from '../engine/exportOptions';
import { fmtPrecise } from '../lib/time';
import { audibleClips, clipEnd, contentEnd, neededMediaIds } from '../lib/timeline';
import { Dialog } from './Dialog';
import { ICheck, IDownload } from './Icons';

interface Props {
  clips: Clip[];
  tracks: Track[];
  media: MediaItem[];
  length: number;
  range: Range | null;
  projectName: string;
  onClose: () => void;
}

const FPS = [24, 25, 30, 60];
const CODEC_NAMES: Record<string, string> = { avc: 'H.264', hevc: 'H.265', vp9: 'VP9', av1: 'AV1', aac: 'AAC', opus: 'Opus', 'pcm-s16': 'PCM' };
const Q: [Quality, string][] = [
  ['draft', 'Draft'],
  ['std', 'Standard'],
  ['high', 'High'],
];

function Opts<T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="opts">
      {options.map(([v, l]) => (
        <button key={String(v)} className="opt" aria-pressed={value === v} onClick={() => onPick(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

export function ExportDialog({ clips, tracks, media, length, range, projectName, onClose }: Props) {
  const [name, setName] = useState(projectName.replace(/[\\/:*?"<>|]+/g, '_') || 'export');
  const [scope, setScope] = useState<'all' | 'range'>(range ? 'range' : 'all');
  const [res, setRes] = useState<Res>('1080');
  const [fps, setFps] = useState(30);
  const [format, setFormat] = useState<ExportFormat>('mp4');
  const [aspect, setAspect] = useState<ExportAspect>('landscape');
  const [eta, setEta] = useState<number | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const picker = (window as Window & { showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
  const [quality, setQuality] = useState<Quality>('std');
  const [phase, setPhase] = useState<'form' | 'busy' | 'done'>('form');
  const [prog, setProg] = useState({ f: 0, n: 1 });
  const [error, setError] = useState<string | null>(null);
  const [out, setOut] = useState<{ url: string; mb: number; codec: string; tempName?: string; saved?: boolean } | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => () => {
    if (!out) return;
    URL.revokeObjectURL(out.url);
    // Allow a browser download that just started to finish reading the OPFS file.
    if (out.tempName) setTimeout(() => { void import('../engine/export').then(m => m.removeExportTemp(out.tempName!)); }, 60_000);
  }, [out]);

  const from = scope === 'range' && range ? range.a : 0;
  const to = scope === 'range' && range ? range.b : Math.max(length, contentEnd(clips));
  const span = to - from;
  const inScope = clips.filter((c) => clipEnd(c) > from && c.start < to);
  const audioOnly = isAudioOnly(format);
  const needed = audioOnly ? new Set(audibleClips(inScope, tracks).filter(c => !c.muted && media.find(m => m.id === c.mediaId)?.hasAudio).map(c => c.mediaId)) : neededMediaIds(inScope, tracks, media);
  const missing = media.filter((m) => !m.available && needed.has(m.id));

  async function start(direct = false) {
    setError(null);
    let destination: FileSystemFileHandle | undefined;
    if (direct && picker) {
      try { destination = await picker.call(window, { suggestedName: fileName }); }
      catch (e) { if ((e as Error).name !== 'AbortError') setError((e as Error).message); return; }
    }
    setProg({ f: 0, n: 1 });
    setEta(null);
    setCancelling(false);
    const started = performance.now();
    setPhase('busy');
    abort.current = new AbortController();
    try {
      const { exportMp4 } = await import('../engine/export');
      const { blob, videoCodec, tempName, saved } = await exportMp4({
        clips,
        tracks,
        media,
        from,
        to,
        res,
        fps,
        quality,
        format,
        aspect,
        destination,
        signal: abort.current.signal,
        onProgress: (f, n) => {
          setProg({ f, n });
          setEta(secondsRemaining((performance.now() - started) / 1000, f, n));
        },
      });
      setOut({ url: URL.createObjectURL(blob), mb: Math.max(0.1, Math.round((blob.size / 1048576) * 10) / 10), codec: CODEC_NAMES[videoCodec] ?? videoCodec, tempName, saved });
      setPhase('done');
    } catch (e) {
      if ((e as Error).name === 'AbortError') {
        setPhase('form');
        return;
      }
      setError((e as Error).message || 'Export failed.');
      setPhase('form');
    }
  }

  const fileName = (name.trim().replace(/[\\/:*?"<>|]+/g, '_') || 'export') + '.' + format;
  const dimensions = exportDimensions(res, aspect);
  const pct = Math.round((prog.f / prog.n) * 100);
  return (
    <Dialog title="Export video" id="export-title" onClose={onClose} busy={phase === 'busy'}>
      {phase === 'form' && (
        <>
          <div className="field">
            <label htmlFor="file-name">File name</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input id="file-name" className="text" style={{ flex: '1 1 auto', minWidth: 0, height: 40 }} value={name} onChange={(e) => setName(e.target.value)} />
              <span className="tc sub">.{format}</span>
            </div>
          </div>
          <div className="field">
            <span className="flabel">What to export</span>
            <Opts
              label="What to export"
              value={scope}
              onPick={setScope}
              options={
                [['all', `Whole timeline  0:00.0 – ${fmtPrecise(length)}`] as ['all' | 'range', string]].concat(
                  range ? [['range', `Selected range  ${fmtPrecise(range.a)} – ${fmtPrecise(range.b)}`]] : [],
                )
              }
            />
          </div>
          <div className="field">
            <span className="flabel">Format</span>
            <Opts label="Format" value={format} onPick={setFormat} options={(Object.keys(FORMATS) as ExportFormat[]).map(f => [f, FORMATS[f].label])} />
          </div>
          {!audioOnly && <>
          <div className="field">
            <span className="flabel">Presets</span>
            <div className="opts" role="group" aria-label="Presets">{PRESETS.map(p => <button className="opt" key={p.name} onClick={() => {
              setRes(p.res); setAspect(p.aspect); setFps(p.fps);
            }}>{p.name}</button>)}</div>
          </div>
          <div className="field">
            <span className="flabel">Resolution</span>
            <Opts label="Resolution" value={res} onPick={setRes} options={(Object.keys(RES) as Res[]).map((r) => [r, `${RES[r].label} · ${exportDimensions(r, aspect).w}×${exportDimensions(r, aspect).h}`])} />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24 }}>
            <div className="field">
              <span className="flabel">Frame rate</span>
              <Opts label="Frame rate" value={fps} onPick={setFps} options={FPS.map((f) => [f, String(f)])} />
            </div>
            <div className="field">
              <span className="flabel">Quality</span>
              <Opts label="Quality" value={quality} onPick={setQuality} options={Q} />
            </div>
          </div>
          </>}
          <div className="summary">
            <span>{FORMATS[format].description}{!audioOnly && ` · ${dimensions.w}×${dimensions.h}`}</span>
            <span>
              Length <span className="tc">{fmtPrecise(span)}</span>
            </span>
            <span>About {estimateExportMB(span, res, quality, format)} MB</span>
          </div>
          {!audioOnly && res === '2160' && <p className="note">4K export can be slow and needs a lot of memory. Keep the tab open.</p>}
          {missing.length > 0 && (
            <p className="err" role="alert">
              Import these files again before exporting: {missing.map((m) => m.name).join(', ')}
            </p>
          )}
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <div className="actions">
            <button className="btn lg" onClick={onClose}>
              Cancel
            </button>
            {picker && <button className="btn lg" onClick={() => void start(true)} disabled={missing.length > 0}>Save directly to disk</button>}
            <button className="btn primary lg" onClick={() => void start()} disabled={missing.length > 0}>
              Export
            </button>
          </div>
        </>
      )}
      {phase === 'busy' && (
        <>
          <span style={{ color: 'var(--text2)' }}>Rendering {fileName} in your browser. Keep this tab open.</span>
          <div className="progress" role="progressbar" aria-label="Export progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div style={{ width: `${pct}%` }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <span className="tc sub" style={{ fontSize: 12 }}>
              {audioOnly ? 'Audio' : `Frame ${prog.f} of ${prog.n}`} · {pct}%{eta !== null ? ` · about ${fmtPrecise(eta)} remaining` : ' · estimating…'}
            </span>
            <button className="btn" style={{ height: 36 }} disabled={cancelling} onClick={() => { setCancelling(true); abort.current?.abort(); }}>
              {cancelling ? 'Cancelling…' : 'Cancel export'}
            </button>
          </div>
        </>
      )}
      {phase === 'done' && out && (
        <>
          <div className="result">
            <ICheck size={28} style={{ color: 'var(--accent)', flex: '0 0 auto' }} />
            <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <span style={{ fontWeight: 600, wordBreak: 'break-all' }}>{fileName} {out.saved ? 'saved' : 'is ready'}</span>
              <span className="sub" style={{ fontSize: 12 }}>
                {scope === 'range' ? 'Range' : 'Whole timeline'} {fmtPrecise(from)} – {fmtPrecise(to)} · {!audioOnly && `${dimensions.w}×${dimensions.h} · ${fps} fps · `}{out.codec} · {out.mb} MB
              </span>
            </span>
          </div>
          <div className="actions">
            <button className="btn lg" onClick={onClose}>
              Close
            </button>
            <a className="btn primary lg" href={out.url} download={fileName} style={{ textDecoration: 'none' }} data-testid="download">
              <IDownload />
              Download {FORMATS[format].label}
            </a>
          </div>
        </>
      )}
    </Dialog>
  );
}
