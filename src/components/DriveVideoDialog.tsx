import { useEffect, useRef, useState } from 'react';
import type { MediaItem } from '../types';
import { driveShareUrl, importDriveVideo, parseDriveLink, DriveImportError, type DriveProgress } from '../lib/driveVideo';
import { Dialog } from './Dialog';

interface Props {
  onClose: () => void;
  onImported: (file: File, signal: AbortSignal) => Promise<MediaItem>;
  onAddToTimeline: (item: MediaItem) => void;
}

const configuredKey = (import.meta.env.VITE_GOOGLE_DRIVE_API_KEY as string | undefined)?.trim();
const mb = (bytes: number) => (bytes / 1048576).toFixed(1) + ' MB';

export function DriveVideoDialog({ onClose, onImported, onAddToTimeline }: Props) {
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [phase, setPhase] = useState<'form' | 'download' | 'probe' | 'done'>('form');
  const [progress, setProgress] = useState<DriveProgress>({ loaded: 0 });
  const [error, setError] = useState('');
  const [fallback, setFallback] = useState('');
  const [item, setItem] = useState<MediaItem | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const busy = phase === 'download' || phase === 'probe';

  function close() {
    abort.current?.abort();
    onClose();
  }

  async function start() {
    if (abort.current) return;
    setError('');
    setFallback('');
    let share: string;
    try { share = driveShareUrl(parseDriveLink(url)); }
    catch (err) { setError((err as Error).message); return; }
    const controller = new AbortController();
    abort.current = controller;
    setProgress({ loaded: 0 });
    setPhase('download');
    try {
      const file = await importDriveVideo(url, { apiKey: configuredKey || key, signal: controller.signal, onProgress: setProgress });
      controller.signal.throwIfAborted();
      setPhase('probe');
      const result = await onImported(file, controller.signal);
      controller.signal.throwIfAborted();
      setItem(result);
      setPhase('done');
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof DriveImportError ? err.message : `Could not import this video: ${(err as Error).message}`);
      setFallback(share);
      setPhase('form');
    } finally {
      if (abort.current === controller) abort.current = null;
    }
  }

  const pct = progress.total ? Math.min(100, Math.round(progress.loaded / progress.total * 100)) : undefined;
  return (
    <Dialog title="Import video from Google Drive" id="drive-title" onClose={close} busy={busy}>
      {phase === 'form' && (
        <form onSubmit={(e) => { e.preventDefault(); void start(); }}>
          <div className="field">
            <label htmlFor="drive-url">Google Drive video link</label>
            <input id="drive-url" className={'text' + (error ? ' bad' : '')} type="text" inputMode="url"
              placeholder="https://drive.google.com/file/d/…/view" value={url}
              onChange={(e) => { setUrl(e.target.value); setError(''); setFallback(''); }}
              aria-describedby={error ? 'drive-error' : 'drive-help'} />
            {error && <span className="err" id="drive-error" role="alert">{error}</span>}
          </div>
          <p className="note" id="drive-help">Share a video with Anyone with the link and allow downloads. Its original file will be copied into your browser for editing and export.</p>
          {!configuredKey && (
            <div className="field">
              <label htmlFor="drive-key">Google Drive API key (optional)</label>
              <input id="drive-key" className="text" type="password" autoComplete="off" value={key}
                onChange={(e) => setKey(e.target.value)} placeholder="Browser API key" />
              <p className="note">Drive may block direct downloads without a browser API key. Use a key with the Google Drive API enabled and your website authorized. The key is not saved.</p>
            </div>
          )}
          {fallback && <p className="note"><a href={fallback} target="_blank" rel="noopener noreferrer">Open in Google Drive</a> to download the video manually, then use Import file.</p>}
          <div className="actions">
            <button className="btn lg" type="button" onClick={close}>Cancel</button>
            <button className="btn primary lg" type="submit">Import video</button>
          </div>
        </form>
      )}
      {busy && (
        <>
          <p role="status">{phase === 'probe' ? 'Reading and saving the video…' : 'Downloading original video…'}</p>
          <progress aria-label="Downloading video" max={100} value={phase === 'probe' ? 100 : pct} style={{ width: '100%' }} />
          <span className="tc sub" style={{ fontSize: 12 }}>{mb(progress.loaded)}{progress.total ? ' / ' + mb(progress.total) : ''}</span>
          <div className="actions"><button className="btn lg" onClick={close}>Cancel import</button></div>
        </>
      )}
      {phase === 'done' && item && (
        <>
          <div className="result">
            <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <span style={{ fontWeight: 600, wordBreak: 'break-all' }}>{item.name}</span>
              <span className="sub">Added to the source bin · {item.meta}</span>
            </span>
          </div>
          <div className="actions">
            <button className="btn lg" onClick={close}>Done</button>
            <button className="btn primary lg" onClick={() => { onAddToTimeline(item); close(); }}>Add to timeline</button>
          </div>
        </>
      )}
    </Dialog>
  );
}
