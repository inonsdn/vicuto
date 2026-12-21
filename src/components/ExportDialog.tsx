import { useEffect, useRef, useState } from 'react';
import type { Clip, MediaItem, ProjectSettings, Range, Track, Transition } from '../types';
import { estimateMB, RES, exportDimensions, type Quality, type Res } from '../engine/exportOptions';
import { PROJECT_FPS } from '../lib/projectSettings';
import { fmtPrecise } from '../lib/time';
import { contentEnd, neededMediaIds } from '../lib/timeline';
import { intersectsRange, transitionWindows } from '../lib/transitions';
import { Dialog } from './Dialog';
import { ICheck, IDownload } from './Icons';

interface Props {
  clips: Clip[];
  tracks: Track[];
  transitions?: Transition[];
  media: MediaItem[];
  length: number;
  range: Range | null;
  projectName: string;
  settings: ProjectSettings;
  onClose: () => void;
}

const CODEC_NAMES: Record<string, string> = { avc: 'H.264', hevc: 'H.265', vp9: 'VP9', av1: 'AV1' };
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

export function ExportDialog({ clips, tracks, transitions, media, length, range, projectName, settings, onClose }: Props) {
  const [name, setName] = useState(projectName.replace(/[\\/:*?"<>|]+/g, '_') || 'export');
  const [scope, setScope] = useState<'all' | 'range'>(range ? 'range' : 'all');
  const [res, setRes] = useState<Res>('1080');
  const [fps, setFps] = useState(settings.fps);
  const [quality, setQuality] = useState<Quality>('std');
  const [phase, setPhase] = useState<'form' | 'busy' | 'done'>('form');
  const [prog, setProg] = useState({ f: 0, n: 1 });
  const [error, setError] = useState<string | null>(null);
  const [out, setOut] = useState<{ url: string; mb: number; codec: string } | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => () => void (out && URL.revokeObjectURL(out.url)), [out]);

  const from = scope === 'range' && range ? range.a : 0;
  const to = scope === 'range' && range ? range.b : Math.max(length, contentEnd(clips));
  const span = to - from;
  const dimensions = exportDimensions(res, settings);
  const needed = neededMediaIds(clips.filter((c) => intersectsRange(c,transitionWindows(clips,transitions),from,to)), tracks, media);
  const missing = media.filter((m) => !m.available && needed.has(m.id));

  async function start() {
    setError(null);
    setPhase('busy');
    abort.current = new AbortController();
    try {
      const { exportMp4 } = await import('../engine/export');
      const { blob, videoCodec } = await exportMp4({
        clips,
        settings,
        tracks,
        transitions,
        media,
        from,
        to,
        res,
        fps,
        quality,
        signal: abort.current.signal,
        onProgress: (f, n) => setProg({ f, n }),
      });
      setOut({ url: URL.createObjectURL(blob), mb: Math.max(0.1, Math.round((blob.size / 1048576) * 10) / 10), codec: CODEC_NAMES[videoCodec] ?? videoCodec });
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

  const fileName = (name.trim() || 'export') + '.mp4';
  const pct = Math.round((prog.f / prog.n) * 100);
  return (
    <Dialog title="Export video" id="export-title" onClose={onClose} busy={phase === 'busy'}>
      {phase === 'form' && (
        <>
          <div className="field">
            <label htmlFor="file-name">File name</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input id="file-name" className="text" style={{ flex: '1 1 auto', minWidth: 0, height: 40 }} value={name} onChange={(e) => setName(e.target.value)} />
              <span className="tc sub">.mp4</span>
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
            <span className="flabel">Resolution</span>
            <Opts label="Resolution" value={res} onPick={setRes} options={(Object.keys(RES) as Res[]).map((r) => { const d = exportDimensions(r, settings); return [r, `${d.label} · ${d.w}×${d.h}`]; })} />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24 }}>
            <div className="field">
              <span className="flabel">Frame rate</span>
              <Opts label="Frame rate" value={fps} onPick={setFps} options={PROJECT_FPS.map((f) => [f, String(f)])} />
            </div>
            <div className="field">
              <span className="flabel">Quality</span>
              <Opts label="Quality" value={quality} onPick={setQuality} options={Q} />
            </div>
          </div>
          <div className="summary">
            <span>MP4 · H.264 video · AAC audio</span>
            <span>
              Length <span className="tc">{fmtPrecise(span)}</span>
            </span>
            <span>About {estimateMB(span, res, quality)} MB</span>
          </div>
          {res === '2160' && <p className="note">4K export can be slow and needs a lot of memory. Keep the tab open.</p>}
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
            <button className="btn primary lg" onClick={start} disabled={missing.length > 0}>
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
              Frame {prog.f} of {prog.n} · {pct}%
            </span>
            <button className="btn" style={{ height: 36 }} onClick={() => abort.current?.abort()}>
              Cancel export
            </button>
          </div>
        </>
      )}
      {phase === 'done' && out && (
        <>
          <div className="result">
            <ICheck size={28} style={{ color: 'var(--accent)', flex: '0 0 auto' }} />
            <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <span style={{ fontWeight: 600, wordBreak: 'break-all' }}>{fileName} is ready</span>
              <span className="sub" style={{ fontSize: 12 }}>
                {scope === 'range' ? 'Range' : 'Whole timeline'} {fmtPrecise(from)} – {fmtPrecise(to)} · {dimensions.w}×{dimensions.h} · {fps} fps · {out.codec} · {out.mb} MB
              </span>
            </span>
          </div>
          <div className="actions">
            <button className="btn lg" onClick={onClose}>
              Close
            </button>
            <a className="btn primary lg" href={out.url} download={fileName} style={{ textDecoration: 'none' }} data-testid="download">
              <IDownload />
              Download MP4
            </a>
          </div>
        </>
      )}
    </Dialog>
  );
}
